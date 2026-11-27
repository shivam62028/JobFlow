const { boards, jobUrl } = globalThis.JobFlowCapture;
const connect = document.querySelector("#connect");
const manual = document.querySelector("#manual");
const automatic = document.querySelector("#automatic");
const status = document.querySelector("#status");
const portal = document.querySelector("#portal");
let settings;

async function send(message) {
  const reply = await chrome.runtime.sendMessage(message);
  if (!reply?.ok)
    throw new Error(reply?.error || "JobFlow extension is unavailable.");
  return reply.data;
}

async function refresh() {
  settings = await send({ type: "settings" });
  connect.hidden = Boolean(settings.origin);
  document.querySelector("#connected").hidden = !settings.origin;
  portal.hidden = !settings.origin;
  if (settings.origin) portal.href = settings.origin;
  automatic.checked = Boolean(settings.automatic);
  status.textContent = settings.status || "";
  document.querySelector("#pending").hidden = !settings.pending;
  document.querySelector("#pending-count").textContent =
    settings.pending + " pending save(s)";
}

async function perform(control, operation) {
  control.disabled = true;
  try {
    await operation();
    await refresh();
  } catch (error) {
    await refresh().catch(() => {});
    status.textContent = error.message;
  } finally {
    control.disabled = false;
  }
}

connect.addEventListener("submit", (event) => {
  event.preventDefault();
  void perform(event.submitter, async () => {
    const url = new URL(connect.elements.origin.value);
    if (!(
      url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "localhost")
    )) {
      throw new Error("Use an HTTPS JobFlow URL.");
    }
    if (!/^jf_[\w-]{43}$/.test(connect.elements.token.value.trim()))
      throw new Error("Paste the key from JobFlow.");
    const origins = [url.protocol + "//" + url.hostname + "/*"];
    if (!(await chrome.permissions.request({ origins })))
      throw new Error("Allow access to your JobFlow site.");
    await send({
      type: "connect",
      origin: url.origin,
      token: connect.elements.token.value.trim(),
    });
    connect.elements.token.value = "";
  });
});

automatic.addEventListener("change", () => {
  void perform(automatic, async () => {
    const enabled = automatic.checked;
    if (enabled && !(await chrome.permissions.request({ origins: boards }))) {
      throw new Error(
        "Automatic tracking requires permission for the supported boards.",
      );
    }
    await send({ type: "tracking", enabled });
  });
});

manual.addEventListener("submit", (event) => {
  event.preventDefault();
  const job = Object.fromEntries(new FormData(manual));
  void perform(event.submitter, () => send({ type: "manual", job }));
});

document
  .querySelector("#retry")
  .addEventListener("click", ({ currentTarget }) => {
    void perform(currentTarget, () => send({ type: "retry" }));
  });

document
  .querySelector("#discard")
  .addEventListener("click", ({ currentTarget }) => {
    if (confirm("Discard the pending saves stored in this browser?")) {
      void perform(currentTarget, () => send({ type: "discard" }));
    }
  });

document
  .querySelector("#disconnect")
  .addEventListener("click", ({ currentTarget }) => {
    if (
      settings.pending &&
      !confirm(
        "Disconnect and discard the pending saves stored in this browser?",
      )
    )
      return;
    void perform(currentTarget, () => send({ type: "disconnect" }));
  });

async function prefill() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url) return;
  manual.elements.url.value = jobUrl(tab.url);
  try {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({
      target,
      files: ["capture.js", "scan.js"],
    });
    const [{ result }] = await chrome.scripting.executeScript({
      target,
      func: () => globalThis.scanJobFlowPage().job,
    });
    for (const name of ["url", "role", "company"]) {
      if (result?.[name] && !manual.elements[name].matches(":focus"))
        manual.elements[name].value = result[name];
    }
  } catch {
    // Browser pages can block scripts. The fields remain editable.
  }
}

connect.elements.origin.value =
  "https://jobflow-demo-1180b1f9.centralindia.cloudapp.azure.com";
refresh()
  .then(prefill)
  .catch((error) => {
    status.textContent = error.message;
  });
