import { api, ApiError } from "../api/client";
import { MapDocument } from "../map/document";
import { serializeDocument } from "../map/yaml";
import { applyPatch, capture, validatePatch } from "./patch";
import { UID_STRIDE, type Action, type Cursor, type Joined, type Peer, type Update, type Snapshot } from "./protocol";

export class RoomError extends Error {
    constructor(readonly status: number) { super(String(status)); }
}
export async function roomRequest<T>(route: string, data: object, invite = "", member = "", signal?: AbortSignal): Promise<T> {
    if (!api) throw new RoomError(404);
    try {
        return await api.client.request<T>("POST", "/collab/" + route, {
            body: { ...data, invite, member }, signal: signal ?? AbortSignal.timeout(60000),
        });
    } catch (error) {
        throw new RoomError(error instanceof ApiError ? error.status : 0);
    }
}

export class SharedSession {
    private confirmed: MapDocument;
    private mirror: MapDocument;
    private queue: Action[] = [];
    private nextSeq = 1;
    private uid: number;
    private savedRevision: number;
    private timer?: ReturnType<typeof setTimeout>;
    private running = false;
    private closed = false;
    private received?: { reply: Update; sent?: Action };
    private availableUndo = false;
    private availableRedo = false;
    private internal = false;
    private needsSnapshot = false;
    revision: number;
    cursor: Cursor = null;
    peers: Peer[] = [];
    online = true;
    failure = 0;
    private message = "";
    noticeVersion = 0;
    get notice() { return this.message; }
    set notice(value: string) { this.message = value; this.noticeVersion++; }
    get pending() { return this.queue.length; }
    get canUndo() { return !this.pending && this.online && this.availableUndo; }
    get canRedo() { return !this.pending && this.online && this.availableRedo; }
    get modified() { return !!this.pending || this.revision !== this.savedRevision; }

    constructor(readonly doc: MapDocument, readonly join: Joined, private readonly changed: () => void, needsSave = false) {
        this.uid = join.firstUid;
        this.savedRevision = this.revision = join.revision;
        if (needsSave) this.savedRevision = -1;
        this.confirmed = new MapDocument(join.text);
        this.mirror = new MapDocument(join.text);
        doc.journal.clearHistory();
        doc.shared = this;
        doc.journal.committed = edit => {
            if (this.internal) return;
            try {
                const patch = capture(this.mirror, doc, edit);
                if (patch.fields.length) {
                    validatePatch(patch);
                    if (new Blob([JSON.stringify(patch)]).size > 12 * 1024 * 1024 - 512) throw new RoomError(413);
                    this.queue.push({ kind: "edit", base: this.revision, seq: this.nextSeq++, patch });
                }
            } catch (e) {
                this.notice = e instanceof RoomError ? "This map or action exceeds the session size limit."
                    : "Could not share this edit. Check the map and try again.";
                // The commit callback precedes the editor's final paint.
                queueMicrotask(() => { if (!this.closed) { this.rebase(); this.changed(); } });
            }
            this.changed();
            this.schedule(0);
        };
        this.schedule(0);
    }
    allocateUid(): number {
        if (this.uid > 2147483647) throw new Error("No entity IDs left in this session");
        const id = this.uid;
        this.uid += UID_STRIDE;
        return id;
    }
    decalId(min: number): number {
        return min + (this.join.seat - 1 - min % UID_STRIDE + UID_STRIDE) % UID_STRIDE;
    }
    history(redo: boolean) {
        if (!(redo ? this.canRedo : this.canUndo)) return;
        this.queue.push({ kind: redo ? "redo" : "undo", base: this.revision, seq: this.nextSeq++ });
        this.schedule(0);
        this.changed();
    }
    markSaved() { this.savedRevision = this.revision; }
    exportText(): string | null {
        if (!this.pending && !this.received) return serializeDocument(this.confirmed.yaml);
        this.notice = "Reconnect and wait for confirmation before saving.";
        this.changed();
        return null;
    }
    private schedule(ms: number) {
        if (this.running || this.closed) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.sync(), ms);
    }
    retry() { this.failure = 0; this.schedule(0); }
    private rebase() {
        this.mirror = new MapDocument(serializeDocument(this.confirmed.yaml));
        for (const action of this.queue) {
            if (action.patch) {
                try { applyPatch(this.mirror, action.patch); }
                catch { /* The server decides the outcome of each queued precondition. */ }
            }
        }
        this.mirror.journal.clearHistory();
        this.doc.restoreShared(serializeDocument(this.mirror.yaml));
    }
    private showResult(result: Update["result"]) {
        if (result === "conflict") this.notice = "Another participant changed this item. Your action was skipped.";
        else if (result === "full") this.notice = "The session is full. Save the map and start a new session.";
        else if (result === "invalid") this.notice = "Could not share this edit. Check the map and try again.";
        else if (!this.pending && this.notice === "Reconnect and wait for confirmation before saving.") this.notice = "";
    }
    private accept(reply: Update, sent?: Action) {
        if (this.revision + reply.events.length !== reply.revision) throw new Error("Missing revisions");
        this.peers = reply.peers;
        this.availableUndo = reply.canUndo;
        this.availableRedo = reply.canRedo;
        const rejected = sent && reply.result !== "ok";
        const ownOnly = sent?.kind === "edit" && reply.events.length === 1 && reply.events[0]!.seat === this.join.seat && !rejected;
        this.internal = true;
        try {
            for (const e of reply.events) applyPatch(this.confirmed, e.patch);
            const stamp = reply.events.at(-1)?.stamp;
            if (stamp) this.confirmed.stampRevision(stamp);
            this.confirmed.journal.clearHistory();
            if (sent) this.queue.shift();
            this.showResult(reply.result);
            this.revision = reply.revision;
            if (rejected || (!ownOnly && reply.events.length)) {
                if (!sent?.patch && !this.pending && !rejected) {
                    for (const e of reply.events) { applyPatch(this.doc, e.patch); applyPatch(this.mirror, e.patch); }
                    this.mirror.journal.clearHistory();
                } else this.rebase();
            }
            if (!this.pending && (reply.events.length || rejected)) this.doc.journal.clearHistory();
            if (stamp) {
                this.doc.stampRevision(stamp);
                this.mirror.stampRevision(stamp);
            }
        } finally { this.internal = false; }
    }
    private async sync() {
        if (this.closed || this.running) return;
        this.running = true;
        try {
            if (this.needsSnapshot) {
                if (this.doc.journal.isOpen) return;
                const snap = await roomRequest<Snapshot>("snapshot", {}, this.join.invite, this.join.member);
                if (this.closed || this.doc.journal.isOpen) return;
                this.confirmed = new MapDocument(snap.text);
                const settled = this.queue.some(a => a.seq === snap.seq);
                this.queue = this.queue.filter(a => a.seq > snap.seq);
                this.revision = snap.revision;
                this.availableUndo = snap.canUndo;
                this.availableRedo = snap.canRedo;
                this.received = undefined;
                this.rebase();
                this.needsSnapshot = false;
                if (settled) this.showResult(snap.result);
            }
            if (!this.received || this.doc.journal.isOpen) {
                const buffered = this.received;
                const sent = buffered ? undefined : this.queue[0];
                const reply = await roomRequest<Update>("sync", { since: buffered?.reply.revision ?? this.revision, cursor: this.cursor, action: sent },
                    this.join.invite, this.join.member);
                if (this.closed) return;
                this.peers = reply.peers;
                this.online = true;
                this.failure = 0;
                if (buffered) {
                    reply.events = buffered.reply.events.concat(reply.events);
                    reply.result = buffered.reply.result;
                }
                this.received = { reply, sent: buffered?.sent ?? sent };
            }
            if (this.doc.journal.isOpen) return;
            const { reply, sent } = this.received;
            this.received = undefined;
            try { this.accept(reply, sent); }
            catch (e) { this.needsSnapshot = true; throw e; }
            this.online = true;
            this.failure = 0;
        } catch (e) {
            this.online = false;
            this.failure = e instanceof RoomError ? e.status : 0;
            if (this.failure === 409) this.needsSnapshot = true;
        } finally {
            this.running = false;
            if (!this.closed) {
                this.changed();
                this.schedule(!this.online ? 2400 : this.pending && !this.received ? 0 : 240);
            }
        }
    }
    close() {
        this.closed = true;
        clearTimeout(this.timer);
        this.doc.shared = undefined;
        this.doc.journal.committed = undefined;
        this.doc.journal.clearHistory();
    }
}

