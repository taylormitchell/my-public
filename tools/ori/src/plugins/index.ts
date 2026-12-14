import type { Plugin } from "../plugin";
import opencode from "./opencode";

/** The plugins every Ori server loads before the ones this machine lists, unless its global config's `disabledPlugins` names them. Each is a folder here whose `index.ts` default-exports the plugin. */
export const bundledPlugins: Plugin[] = [opencode];
