import { FEEDBACK_PUBLIC_ID_PATTERN } from "@bitig/core";
import {
  EMBED_DATA_FORM_ATTRIBUTE,
  EMBED_DEFAULT_HEIGHT_PX,
  EMBED_ERROR_PREFIX,
  EMBED_LABEL,
  EMBED_MAX_HEIGHT_PX,
  EMBED_MIN_HEIGHT_PX,
  EMBED_PANEL_ID,
  EMBED_PANEL_TITLE,
  EMBED_RESIZE_MESSAGE_TYPE,
  EMBED_ROOT_ID,
  EMBED_STYLE_ID,
} from "./constants";

export function setupScript(): string {
  const publicIdPattern = FEEDBACK_PUBLIC_ID_PATTERN.source;
  return `(function () {
  "use strict";
  var ROOT_ID = ${JSON.stringify(EMBED_ROOT_ID)};
  var STYLE_ID = ${JSON.stringify(EMBED_STYLE_ID)};
  var PANEL_ID = ${JSON.stringify(EMBED_PANEL_ID)};
  var DATA_FORM_ATTRIBUTE = ${JSON.stringify(EMBED_DATA_FORM_ATTRIBUTE)};
  var PUBLIC_ID_PATTERN = new RegExp(${JSON.stringify(publicIdPattern)});
  var RESIZE_MESSAGE_TYPE = ${JSON.stringify(EMBED_RESIZE_MESSAGE_TYPE)};
  var LABEL = ${JSON.stringify(EMBED_LABEL)};
  var PANEL_TITLE = ${JSON.stringify(EMBED_PANEL_TITLE)};
  var ERROR_PREFIX = ${JSON.stringify(EMBED_ERROR_PREFIX)};
  var DEFAULT_HEIGHT_PX = ${String(EMBED_DEFAULT_HEIGHT_PX)};
  var MIN_HEIGHT_PX = ${String(EMBED_MIN_HEIGHT_PX)};
  var MAX_HEIGHT_PX = ${String(EMBED_MAX_HEIGHT_PX)};

  var script = document.currentScript;
  if (!script || !script.src) {
    console.error(ERROR_PREFIX + " must be loaded with a src attribute");
    return;
  }
  var publicId = script.getAttribute(DATA_FORM_ATTRIBUTE);
  if (!publicId || !PUBLIC_ID_PATTERN.test(publicId)) {
    console.error(ERROR_PREFIX + " " + DATA_FORM_ATTRIBUTE + " is missing or not a valid form id");
    return;
  }
  if (document.getElementById(ROOT_ID)) return;

  var bitigOrigin = new URL(script.src).origin;

  // Host page URL without query and fragment, so tokens or other sensitive values in the URL are not sent.
  function currentPageUrl() {
    var url = window.location.origin + window.location.pathname;
    return /^https?:\\/\\//.test(url) ? url : "";
  }

  function formUrl() {
    var base = bitigOrigin + "/f/" + encodeURIComponent(publicId) + "?embed=1";
    var pageUrl = currentPageUrl();
    return pageUrl ? base + "&pageUrl=" + encodeURIComponent(pageUrl) : base;
  }

`;
}
