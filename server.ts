// bb-plugin-right-click — backend entry. All behavior lives in the frontend
// overlay (app.tsx); this entry exists because the manifest requires one.
import type { BbPluginApi } from "@get-bb/plugin-sdk";

export default async function plugin(bb: BbPluginApi) {
  bb.log.info("loaded");
}
