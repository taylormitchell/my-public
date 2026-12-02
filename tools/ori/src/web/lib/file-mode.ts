import { create } from "zustand";

/** The open file page's mode, preview or editor, for the Edit and Preview control in the top bar; a running HTML page takes the whole page. */
export const useFileMode = create<{ path: string | null; previewing: boolean; html: boolean; toggle: () => void }>(() => ({ path: null, previewing: true, html: false, toggle: () => {} }));
