# Troubleshooting

## Connection refused / fetch failed

- Zotero not running → start it
- Addon not loaded → visit `http://127.0.0.1:23119/zotero-pair/status` in browser; if "No endpoint found", reload via **Tools → Developer → Run JavaScript**:

```js
Services.scriptloader.loadSubScript(
  'file:///path/to/addon/zotero-pair.js?' + Date.now()
);
ZoteroPair.init({
  id: 'zotero-pair@zotero-pair.dev',
  version: '0.4.0',
  rootURI: 'file:///path/to/addon/'
});
```

- Sandboxed CLI → ensure `localhost:23119` is allowed

## No active reader

Open a PDF in a Zotero reader tab (double-click any PDF attachment).

## Wrong collection returned

`collection` reads the sidebar selection first. Click the desired collection in Zotero's left panel, then re-run. Check `source` field: `"sidebar"` = reading your selection; `"reader"` = fell back to paper's collection.

## Hyperlinks don't work

`zotero://note/jump` links only function when clicked inside Zotero's note editor. External browsers and apps cannot handle this URL scheme.

## Notes missing after ingest-write

- Verify `parentKey` matches the paper's item key (from `reader` output)
- Check `ingest-write` response for errors
- Expand the parent item in Zotero's library view to see child notes

## Hot reload

After editing `addon/zotero-pair.js`, reload without restarting Zotero. Use the JS console (**Tools → Developer → Run JavaScript**), not `exec` — `shutdown()` kills the exec endpoint mid-request:

```js
const old = { id: ZoteroPair.id, version: ZoteroPair.version, rootURI: ZoteroPair.rootURI };
ZoteroPair.shutdown(); delete ZoteroPair;
Services.scriptloader.loadSubScript(old.rootURI + 'zotero-pair.js?' + Date.now());
ZoteroPair.init(old);
```
