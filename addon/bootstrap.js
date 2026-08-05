/* Zotero Pair — bootstrap.js */

var ZoteroPair;

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }) {
  Zotero.debug("[Zotero Pair] startup: rootURI=" + rootURI);
  try {
    Services.scriptloader.loadSubScript(rootURI + "zotero-pair.js");
    Zotero.debug("[Zotero Pair] script loaded, typeof ZoteroPair=" + typeof ZoteroPair);
    ZoteroPair.init({ id, version, rootURI });
    Zotero.debug("[Zotero Pair] init complete");
  } catch (e) {
    Zotero.debug("[Zotero Pair] startup error: " + e);
    Zotero.logError(e);
  }
}

function shutdown({ id, version, resourceURI, rootURI }, reason) {
  Zotero.debug("[Zotero Pair] shutdown");
  if (ZoteroPair) {
    try { ZoteroPair.shutdown(); } catch (e) { Zotero.debug("[Zotero Pair] shutdown error: " + e); }
    ZoteroPair = undefined;
  }
}

function uninstall(data, reason) {}
