importScripts("capture.js");

const { boards, jobUrl, posting, relatedConfirmation } =
  globalThis.JobFlowCapture;
const browserScript = "jobflow-auto";
const retryAlarm = "jobflow-retry";
const privateStorage = chrome.storage.local.setAccessLevel({
  accessLevel: "TRUSTED_CONTEXTS",
});
let pendingWork = Promise.resolve();

function serialize(run) {
  const operation = pendingWork.then(() => privateStorage).then(run);
  pendingWork = operation.catch(() => {});
  return operation;
}

async function configureTracking(enabled) {
  const registered = await chrome.scripting.getRegisteredContentScripts({
    ids: [browserScript],
  });
  if (enabled && !registered.length) {
    if (!(await chrome.permissions.contains({ origins: boards })))
      throw new Error("Allow access to the supported job boards first.");
    await chrome.scripting.registerContentScripts([
      {
        id: browserScript,
        matches: boards,
        js: ["capture.js", "scan.js", "watch.js"],
        runAt: "document_idle",
        persistAcrossSessions: true,
      },
    ]);
  } else if (!enabled && registered.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [browserScript] });
  }
  await chrome.storage.local.set({ automatic: enabled });
}

function cleanJob(input) {
  const company =
    typeof input?.company === "string"
      ? input.company.trim().slice(0, 120)
      : "";
  const role =
    typeof input?.role === "string" ? input.role.trim().slice(0, 120) : "";
  const location =
    typeof input?.location === "string"
      ? input.location.trim().slice(0, 120)
      : "";
  const url = jobUrl(input?.url);
  if (!company || !role || !url)
    throw new Error("Enter a company, role, and valid posting URL.");
  return { company, role, location, url };
}

async function flushQueue() {
  const { connection, queue = [] } = await chrome.storage.local.get([
    "connection",
    "queue",
  ]);
  if (!connection || !queue.length) return;
  for (let sent = 0; sent < 4 && queue.length; sent++) {
    let status = "Saved to JobFlow.";
    try {
      const response = await fetch(
        connection.origin + "/api/extension/capture",
        {
          method: "POST",
          credentials: "omit",
          redirect: "error",
          headers: {
            Authorization: "Bearer " + connection.token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(queue[0]),
          signal: AbortSignal.timeout(12000),
        },
      );
      if (response.status === 401)
        throw Object.assign(
          new Error("Extension key expired or was revoked. Connect again."),
          { pause: true },
        );
      if (!response.ok)
        throw Object.assign(
          new Error("JobFlow returned HTTP " + response.status + "."),
          { pause: response.status < 500 && response.status !== 429 },
        );
      const result = await response.json();
      status = result.saved
        ? "Saved to JobFlow as Applied."
        : "This posting is already in JobFlow.";
    } catch (error) {
      await chrome.storage.local.set({
        queue,
        status: error.message + " Capture kept on this browser.",
      });
      if (!error.pause) chrome.alarms.create(retryAlarm, { delayInMinutes: 1 });
      return;
    }
    queue.shift();
    await chrome.storage.local.set({ queue, status });
  }
  if (queue.length) {
    chrome.alarms.create(retryAlarm, { delayInMinutes: 1 });
  } else {
    await chrome.alarms.clear(retryAlarm);
  }
}

async function enqueue(input) {
  const job = cleanJob(input);
  const { connection, queue = [] } = await chrome.storage.local.get([
    "connection",
    "queue",
  ]);
  if (!connection) throw new Error("Connect your JobFlow account first.");
  if (!queue.some((entry) => entry.url === job.url)) {
    if (queue.length >= 50)
      throw new Error("Capture queue is full. Retry the pending items first.");
    await chrome.storage.local.set({
      queue: [...queue, job],
      status: "Capture queued.",
    });
  }
  await flushQueue();
}

async function handle(message, sender) {
  if (sender.url === chrome.runtime.getURL("popup.html")) {
    if (message.type === "settings") {
      const {
        connection,
        automatic,
        queue = [],
        status,
      } = await chrome.storage.local.get([
        "connection",
        "automatic",
        "queue",
        "status",
      ]);
      return {
        origin: connection?.origin,
        automatic,
        pending: queue.length,
        status,
      };
    }
    if (message.type === "connect") {
      const origin = new URL(message.origin);
      if (
        origin.href !== origin.origin + "/" ||
        !/^jf_[\w-]{43}$/.test(message.token) ||
        !(
          origin.protocol === "https:" ||
          (origin.protocol === "http:" && origin.hostname === "localhost")
        )
      ) {
        throw new Error("Enter your JobFlow origin and a valid extension key.");
      }
      if (
        !(await chrome.permissions.contains({
          origins: [origin.protocol + "//" + origin.hostname + "/*"],
        }))
      )
        throw new Error("Allow access to your JobFlow site first.");
      const { connection } = await chrome.storage.local.get("connection");
      if (connection)
        throw new Error("Disconnect the current account before pairing again.");
      await chrome.storage.local.set({
        connection: { origin: origin.origin, token: message.token },
        status: "Connection saved.",
      });
      return;
    }
    if (message.type === "disconnect") {
      await configureTracking(false);
      await chrome.alarms.clear(retryAlarm);
      await chrome.storage.session.clear();
      await chrome.storage.local.remove(["connection", "queue", "status"]);
      return;
    }
    if (message.type === "tracking")
      return configureTracking(message.enabled === true);
    if (message.type === "manual") return enqueue(message.job);
    if (message.type === "retry") return flushQueue();
    if (message.type === "discard") {
      await chrome.alarms.clear(retryAlarm);
      await chrome.storage.local.remove(["queue", "status"]);
    }
    return;
  }
  if (
    sender.frameId !== 0 ||
    !sender.tab ||
    !sender.url ||
    !boards.some(
      (pattern) => new URL(pattern).origin === new URL(sender.url).origin,
    )
  )
    return;
  const { connection, automatic } = await chrome.storage.local.get([
    "connection",
    "automatic",
  ]);
  if (!connection || !automatic) return;
  const tabKey = "posting-" + sender.tab.id;
  const ref = posting(sender.url);
  if (message.type === "posting" && ref) {
    const job = cleanJob({ ...message.job, url: ref.url });
    await chrome.storage.session.set({
      [tabKey]: { job, timestamp: Date.now() },
    });
  } else if (message.type === "confirmed") {
    const candidate = (await chrome.storage.session.get(tabKey))[tabKey];
    if (
      candidate &&
      Date.now() - candidate.timestamp < 30 * 60 * 1000 &&
      relatedConfirmation(candidate.job.url, sender.url)
    ) {
      await enqueue(candidate.job);
      await chrome.storage.session.remove(tabKey);
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || typeof message.type !== "string") return;
  serialize(() => handle(message, sender)).then(
    (data) => respond({ ok: true, data }),
    (error) => respond({ ok: false, error: error.message }),
  );
  return true;
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === retryAlarm) void serialize(flushQueue).catch(() => {});
});
chrome.tabs.onRemoved.addListener((id) => {
  void serialize(() => chrome.storage.session.remove("posting-" + id)).catch(
    () => {},
  );
});
