import type { Api, Model } from "@earendil-works/pi-ai";
import { modelIdentity } from "../model-catalog";
import { VIRTUAL_CHAT_API } from "../response-model";

/** For user-defined reasoning models the role map is an override, not an allow-list. */
export function roleModel(model: Model<Api>, customChat: ReadonlySet<string>): Model<Api> {
  if (!model.reasoning || model.api === VIRTUAL_CHAT_API ||
      !customChat.has(modelIdentity("chat", model.provider, model.id))) return model;
  const map = model.thinkingLevelMap;
  if (map?.xhigh !== undefined && map.max !== undefined) return model;
  // The SDK requires explicit entries only for these two levels. Overlay the
  // effective map last so null disables a level and aliases keep their meaning.
  return { ...model, thinkingLevelMap: { xhigh: "xhigh", max: "max", ...map } };
}
