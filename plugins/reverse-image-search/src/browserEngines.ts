// Engines that search in the browser by the image's web address. The host
// asks the user before it opens each one (`ui.openExternal`).
export const BROWSER_ENGINES: {
  name: string;
  url: (address: string) => string;
}[] = [
  {
    name: "Google Lens",
    url: (a) =>
      `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(a)}`,
  },
  {
    name: "TinEye",
    url: (a) => `https://tineye.com/search?url=${encodeURIComponent(a)}`,
  },
  {
    name: "Yandex",
    url: (a) =>
      `https://yandex.com/images/search?rpt=imageview&url=${encodeURIComponent(a)}`,
  },
  {
    name: "SauceNAO",
    url: (a) => `https://saucenao.com/search.php?url=${encodeURIComponent(a)}`,
  },
];
