/** P92: a Prima screen named in the office's /prima address (/prima#clock from the phone's
 * Clock in tab) is passed on to Prima, which opens on it. Only a plain screen name is passed,
 * P121b: or a screen and one of its tabs or flows (/prima#purchasing/store, /prima#sop/equip-uniform-request). */
/** P153: a Library link may name one file, folder or document (/prima#library/f:<id>, #library/folder:HR%2F2026). */
/** P154: and a Library search or tab with its own address parts, percent-encoded (#library/search%3Fq%3D...). */
export function primaScreen(hash: string): string {
  return /^#@?[a-z][a-z0-9-]{0,39}(?:\/[A-Za-z0-9][A-Za-z0-9_:.%~-]{0,399})?$/.test(hash) ? hash : "";
}

/** P97: Prima opens in the office's language (Prima's own "BM + English" counts as Malay, so it
 * stays when the office is in Malay). Prima's switch hands its choice back to the office. */
export function handPrimaLanguage(lang: "en" | "ms"): void {
  try {
    if (lang === "ms" && localStorage.getItem("prima.lang") === "mix") return;
    localStorage.setItem("prima.lang", lang);
  } catch {
    /* storage blocked: Prima uses its own default */
  }
}
