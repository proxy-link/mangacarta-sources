const sourceList = document.querySelector("#source-list");
const catalogStatus = document.querySelector("#catalog-status");
const knownIcons = new Set([
  "cubari", "lilymanga", "mangadex", "mangagoku", "mangakatana", "thunderscans", "weebcentral"
]);

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function sourceRow(source) {
  const row = document.createElement("li");
  row.className = "source";

  const initials = source.name.match(/[A-Z]/g)?.slice(0, 2).join("") || source.name.slice(0, 2);
  const icon = textElement("span", "source-icon", initials);
  icon.setAttribute("aria-hidden", "true");
  if (knownIcons.has(source.localId)) {
    const image = new Image(48, 48);
    image.alt = "";
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = `assets/source-icons/${source.localId}.png`;
    icon.append(image);
  }

  const identity = document.createElement("div");
  identity.append(textElement("span", "source-name", source.name));
  const origin = source.network?.browserOrigins?.[0] || source.network?.httpOrigins?.[0];
  if (origin) identity.append(textElement("span", "source-host", new URL(origin).hostname));

  row.append(icon, identity);
  if (source.adult === "mixed") row.append(textElement("span", "source-rating", "Includes mature titles"));
  if (source.adult === "adultOnly") row.append(textElement("span", "source-rating", "Adults only"));
  return row;
}

async function loadCatalog() {
  catalogStatus.textContent = "Loading sources…";
  try {
    const response = await fetch("index.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("Repository index unavailable");
    const index = await response.json();
    const sources = index.bundles.flatMap(bundle => bundle.sources);
    sources.sort((first, second) => first.name.localeCompare(second.name));
    sourceList.replaceChildren(...sources.map(sourceRow));
    document.querySelector("#source-count").textContent =
      sources.length === 1 ? "1 source" : `${sources.length} sources`;
    catalogStatus.textContent = sources.length ? "" : "This repository has no sources yet.";
  } catch {
    const indexLink = textElement("a", "", "Open the repository index");
    indexLink.href = "index.json";
    catalogStatus.replaceChildren("The source list is unavailable. ", indexLink, ".");
  }
}

const copyButton = document.querySelector("#copy");
if (navigator.clipboard?.writeText) {
  copyButton.hidden = false;
  copyButton.addEventListener("click", async () => {
    const address = document.querySelector("#address");
    const status = document.querySelector("#copy-status");
    try {
      await navigator.clipboard.writeText(address.value);
      status.textContent = "Address copied.";
    } catch {
      address.select();
      status.textContent = "Copy the selected address.";
    }
  });
}

loadCatalog();
