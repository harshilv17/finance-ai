/** Runs before the first paint. The page is sent in its light colours; this switches it for people who chose dark. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("fa:theme")==="dark")delete document.documentElement.dataset.theme}catch(e){}`;
