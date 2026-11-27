(() => {
  function structuredPosting() {
    const visit = (entry) => {
      if (Array.isArray(entry)) {
        for (const item of entry) {
          const match = visit(item);
          if (match) return match;
        }
      } else if (entry && typeof entry === "object") {
        if ([entry["@type"]].flat().includes("JobPosting")) return entry;
        return visit(entry["@graph"]);
      }
    };
    for (const script of document.querySelectorAll(
      'script[type="application/ld+json"]',
    )) {
      try {
        const posting = visit(JSON.parse(script.textContent));
        if (posting) return posting;
      } catch {
        // Some sites include malformed structured data.
      }
    }
  }

  function isVisible(element) {
    return Boolean(
      element?.getClientRects().length &&
      getComputedStyle(element).visibility === "visible",
    );
  }

  const { posting, jobUrl, isConfirmation } = globalThis.JobFlowCapture;
  function scan() {
    const ref = posting(location.href);
    const texts = [
      ...document.querySelectorAll(
        "h1, h2, [role=status], [role=alert], [role=dialog], main p, body > p",
      ),
    ]
      .filter((element) => isVisible(element) && !element.closest("form"))
      .map((element) => element.innerText || "");
    const confirmed = isConfirmation(texts);
    const data = structuredPosting();
    const heading = [...document.querySelectorAll("h1")].find(isVisible);
    const headingTitle = heading?.innerText.trim() || "";
    const boardName = ref?.board
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
    const locationData = [data?.jobLocation].flat()[0]?.address;
    const title =
      data?.title ||
      (!confirmed &&
      ref &&
      !/^(?:apply|application form|submit (?:your )?application)\b/i.test(
        headingTitle,
      )
        ? headingTitle
        : "");
    return {
      confirmed,
      job: {
        company: String(
          data?.hiringOrganization?.name ||
            (ref && !confirmed ? boardName : "") ||
            "",
        )
          .trim()
          .slice(0, 120),
        role: String(title).trim().slice(0, 120),
        location: [locationData?.addressLocality, locationData?.addressRegion]
          .filter(Boolean)
          .join(", ")
          .slice(0, 120),
        url: ref?.url || jobUrl(location.href),
      },
    };
  }

  globalThis.scanJobFlowPage = scan;
})();
