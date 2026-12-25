/** Runs in <head> before first paint, so a saved light theme never flashes dark. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("fa:theme")==="light")document.documentElement.dataset.theme="light"}catch(e){}`;
