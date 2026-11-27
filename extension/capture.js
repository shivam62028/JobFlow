(() => {
  const boards = [
    "https://boards.greenhouse.io/*",
    "https://job-boards.greenhouse.io/*",
    "https://boards.eu.greenhouse.io/*",
    "https://job-boards.eu.greenhouse.io/*",
    "https://jobs.lever.co/*",
    "https://jobs.eu.lever.co/*",
    "https://jobs.ashbyhq.com/*",
  ];
  const hosts = new Set(boards.map((pattern) => new URL(pattern).hostname));
  const confirmation =
    /^(?:your application (?:has been |was )(?:successfully )?(?:submitted|received)|application (?:successfully )?(?:submitted|received)(?: successfully)?|thank you for (?:applying|submitting your application))\b/i;

  function jobUrl(value) {
    try {
      const url = new URL(value);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        return "";
      url.hash = "";
      if (hosts.has(url.hostname))
        url.pathname = url.pathname.replace(/\/(?:apply|application)\/?$/, "");
      for (const key of [...url.searchParams.keys()]) {
        if (
          !["currentJobId", "jobId", "gh_jid", "jk", "vjk"].includes(key) ||
          !/^[\w-]{1,80}$/.test(url.searchParams.get(key))
        )
          url.searchParams.delete(key);
      }
      url.searchParams.sort();
      return url.href.length <= 2048 ? url.href : "";
    } catch {
      return "";
    }
  }

  function posting(value) {
    const url = new URL(value);
    if (!hosts.has(url.hostname) || url.protocol !== "https:") return null;
    const greenhouse = url.hostname.endsWith(".greenhouse.io");
    const path = greenhouse
      ? /^\/([\w.-]+)\/jobs\/(\d+)(?:\/(?:apply|application))?\/?$/
      : /^\/([\w.-]+)\/([a-f\d-]{36})(?:\/(?:apply|application))?\/?$/i;
    const ref = url.pathname.match(path);
    return ref && { board: ref[1], url: jobUrl(url.origin + ref[0]) };
  }

  function relatedConfirmation(candidateUrl, pageUrl) {
    const prior = new URL(candidateUrl);
    const page = new URL(pageUrl);
    if (page.origin !== prior.origin) return false;
    const candidatePath = prior.pathname.replace(/\/$/, "");
    const currentPath = page.pathname.replace(/\/$/, "");
    if (
      currentPath === candidatePath ||
      currentPath.startsWith(candidatePath + "/")
    )
      return true;
    const board = posting(candidateUrl)?.board;
    return Boolean(
      board &&
      new RegExp(
        "^/" +
          board.replaceAll(".", "\\.") +
          "/(?:thanks|thank-you|confirmation|application-confirmation)$",
        "i",
      ).test(currentPath),
    );
  }

  function isConfirmation(lines) {
    return lines.some((line) => {
      const text = line.trim().replace(/\s+/g, " ");
      return (
        text.length <= 240 &&
        confirmation.test(text) &&
        !/\b(?:failed|could not|not submitted|not received|please submit|once submitted)\b/i.test(
          text,
        )
      );
    });
  }

  globalThis.JobFlowCapture = {
    boards,
    jobUrl,
    posting,
    relatedConfirmation,
    isConfirmation,
  };
})();
