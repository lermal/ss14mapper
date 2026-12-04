import type { Patch } from "./patch";

export type Cursor = [number, number] | null;
export interface Peer { seat: number; login: string; cursor: Cursor }
export interface Joined {
    invite: string; member: string; seat: number; firstUid: number; revision: number;
    name: string; build: string; text: string;
}
export interface Action { seq: number; base: number; kind: "edit" | "undo" | "redo"; patch?: Patch }
export interface Revision { seat: number; seq: number; stamp: string; patch: Patch }
export interface Update {
    events: Revision[]; revision: number; peers: Peer[];
    result?: "ok" | "conflict" | "invalid" | "full";
    canUndo: boolean; canRedo: boolean;
}
export const UID_STRIDE = 1024;
export interface Snapshot extends Update { text: string; seq: number }

