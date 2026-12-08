// Re-exports of the vendored UI libraries (Preact + hooks + htm). No build
// step: these are plain ES modules served by the launcher.
import { h, render, Fragment } from '../vendor/preact.mjs';
import { useState, useEffect, useRef, useReducer, useMemo, useCallback, useLayoutEffect } from '../vendor/hooks.mjs';
import htm from '../vendor/htm.mjs';

export const html = htm.bind(h);
export { h, render, Fragment, useState, useEffect, useRef, useReducer, useMemo, useCallback, useLayoutEffect };
