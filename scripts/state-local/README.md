# State and local gallery

Switching and SDK Explorer port the approved mockup templates and kit from the emergency sample, sharing the honua-theme preference. The landing uses the county parcel tokens pending its approved port. The gallery build assembles the pages and checks local links after emitting sample pages.

The Explorer catalogue is derived from the approved `sdk_samples.py` generator. Regenerate after fetching `origin/trunk` and tags in honua-sdk-js, honua-samples and honua-server. Snapshot the SDK at the release the samples pin (`samples/*` pin `@honua/sdk-js` 0.8.0), not sdk-js trunk:

```sh
python3 -I scripts/state-local/sdk_samples.py --root /path/to/workspace --output scripts/state-local/site/sdk-explorer/catalog.json --sdk-ref js-sdk-v0.8.0
```

The generator fails when a catalogued example is missing at that revision, so examples removed from the SDK leave the Explorer. `--samples-ref <pushed commit>` snapshots sample READMEs from a branch whose README changes have not reached trunk yet.

The snapshot records each repository revision and links source files to immutable commits. It contains source excerpts and rendered READMEs, not a claim that every sample runs in a browser.

Runnable previews are derived from the gallery build’s admitted app bundles. The gallery’s public runnable apps are admitted. First Map, sketch editing, spatial analytics and natural-language control remain source/readme entries because their portfolio apps are inactive or moved; this page does not reactivate them. `previews.json` comes from admitted gallery cards and records the app's actual data mode and build commit. Missing bundles remain explicitly unavailable; fixture and hybrid apps disclose demo data. The source snapshot and app build revisions can differ and are shown separately.

Coming-soon journeys stay labelled until their owners clear the deployment, data provenance and public verification gates.
