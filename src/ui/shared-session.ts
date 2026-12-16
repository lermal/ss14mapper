import { isLocalBuild } from "../pack/local";
import { t } from "../i18n";
import { RoomError, type SharedSession } from "../collab/client";
import type { Peer } from "../collab/protocol";
import type { MapCanvas } from "../render/canvas";
import { button, h } from "./icons";
import { showToast } from "./toast";
import "./shared-session.css";

const colours = ["#9ec9eb", "#edbc87", "#a9d8b6", "#d4b8dd", "#e7a9ac"];
const colour = (seat: number) => colours[(seat - 1) % colours.length]!;
const name = (p: Peer) => p.login ? p.login + " #" + p.seat : t("Mapper {{n}}", { n: p.seat });
function setText(el: HTMLElement, value: string) { if (el.textContent !== value) el.textContent = value; }
export function roomMessage(status: number) {
    if (status === 409) return t("The map changed while the session was starting. Try again.");
    if (status === 401) return t("Sign in to edit this shared map.");
    if (status === 403 || status === 404) return t("This session is unavailable. Check the invitation or ask for a new link.");
    if (status === 422) return t("Shared editing requires a format 6 or 7 map with a grid.");
    if (status === 413) return t("This map or action exceeds the session size limit.");
    if (status === 429) return t("Too many requests. Wait a minute and try again.");
    if (status === 507) return t("The server has no room for another session or participant. Try later.");
    return t("Cannot reach the session. Check your connection and retry.");
}
export class SessionPanel {
    session?: SharedSession;
    readonly trigger = button("shared-trigger", t("Share map"), "", () => this.open());
    private box = document.createElement("dialog");
    private intro = h("p");
    private state = h("p", "shared-state");
    private feedback = h("p", "shared-feedback");
    private link = document.createElement("input");
    private invitation = h("label", "shared-invitation", t("Invitation link"));
    private list = h("ul", "shared-members");
    private heading = h("h3", "", t("Participants"));
    private start = button("shared-primary", t("Start session"), "", () => void this.begin());
    private copy = button("", t("Copy link"), "", () => void this.copyLink());
    private retry = button("", t("Reconnect"), "", () => this.session?.retry());
    private login = button("", t("Sign in"), "", () => { this.box.close(); this.signIn(); });
    private detach = button("", t("Keep a local copy"), "", () => { this.box.close(); this.leave(); });
    private close = button("shared-close", t("Close"), "", () => this.box.close());
    private lifetime = h("p", "shared-lifetime", t("The invitation expires after 24 hours without participants. Save a copy to keep the map."));
    private busy = false;
    private error = "";
    private errorStatus = 0;
    private lastMembers = "";
    private lastCursors = "";
    private lastNotice = "";
    private noticeVersion = 0;

    constructor(host: HTMLElement, private readonly map: MapCanvas, private readonly create: () => Promise<void>, private readonly leave: () => void, private readonly signIn: () => void) {
        this.trigger.setAttribute("aria-haspopup", "dialog");
        host.querySelector(".tb-save")?.after(this.trigger);
        this.box.className = "shared-panel";
        this.box.setAttribute("aria-labelledby", "shared-title");
        const title = h("h2", "", t("Shared editing"));
        title.id = "shared-title";
        this.state.setAttribute("role", "status");
        this.feedback.setAttribute("role", "status");
        this.link.readOnly = true;
        this.link.addEventListener("focus", () => this.link.select());
        this.invitation.append(this.link);
        this.box.append(title, this.close, this.intro, this.state, this.invitation, this.copy, this.start, this.heading, this.list, this.feedback, this.login, this.retry, this.detach, this.lifetime);
        this.box.addEventListener("keydown", e => e.stopPropagation());
        window.addEventListener("keydown", e => {
            if (this.box.open && e.key === "Escape") {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.box.close();
            }
        }, true);
        this.box.addEventListener("close", () => this.trigger.focus());
        document.body.append(this.box);
        map.presenceOverlay = g => {
            const s = this.session;
            if (!s?.online) return;
            g.font = "600 12px system-ui";
            for (const p of s.peers) {
                if (!p.cursor || p.seat === s.join.seat) continue;
                const [x, y] = map.screenAt(...p.cursor);
                const label = name(p);
                g.fillStyle = colour(p.seat);
                g.strokeStyle = "#191c20";
                g.beginPath(); g.moveTo(x, y); g.lineTo(x + 2, y + 13); g.lineTo(x + 11, y + 9); g.closePath(); g.fill(); g.stroke();
                const w = Math.ceil(g.measureText(label).width) + 10;
                g.fillRect(x + 9, y + 10, w, 18);
                g.fillStyle = "#191c20";
                g.fillText(label, x + 14, y + 23);
            }
        };
        this.update();
    }
    open() { this.update(); this.box.showModal(); }
    private async begin() {
        this.busy = true; this.error = ""; this.errorStatus = 0; this.update();
        try { await this.create(); }
        catch (e) {
            this.errorStatus = e instanceof RoomError ? e.status : 0;
            this.error = this.errorStatus === 404 ? t("Shared editing is unavailable on this site.") : roomMessage(this.errorStatus);
        }
        finally {
            this.busy = false;
            this.update();
            if (this.box.open) (this.session ? this.copy : this.start).focus();
        }
    }
    private async copyLink() {
        try {
            await navigator.clipboard.writeText(this.link.value);
            setText(this.feedback, t("Link copied."));
        } catch { this.link.focus(); this.link.select(); setText(this.feedback, t("Copy the selected link.")); }
    }
    update() {
        const s = this.session;
        const count = s?.peers.length || 1;
        const pending = s?.pending ? t("Pending: {{n}}", { n: s.pending }) : "";
        const status = s ? [s.online ? t("Connected") : t("Reconnecting…"), pending].filter(Boolean).join(" · ") : "";
        const caption = !s ? t("Share map") : s.pending ? (s.online ? t("To send: {{n}}", { n: s.pending }) : t("Offline") + " · " + s.pending)
            : s.online ? t("Team {{n}}", { n: count }) : t("Offline");
        setText(this.trigger, caption);
        this.trigger.title = t("Shared editing") + (status ? " · " + status : "");
        this.trigger.setAttribute("aria-label", caption + ". " + this.trigger.title);
        this.trigger.classList.toggle("shared-warning", !!s && (!s.online || !!pending));
        const inviteText = s && isLocalBuild(s.join.build)
            ? t("Friends need to sign in and choose their own copy of this build.")
            : t("Signed-in users can join with this link.");
        setText(this.intro, s ? inviteText : t("Invite people to edit this map together."));
        setText(this.state, this.busy ? t("Starting session…") : status);
        this.start.hidden = !!s; this.start.disabled = this.busy;
        this.invitation.hidden = this.copy.hidden = this.list.hidden = this.heading.hidden = !s;
        this.retry.hidden = !s || s.online;
        this.login.hidden = (s?.failure ?? this.errorStatus) !== 401;
        this.detach.hidden = !s;
        if (s) {
            const url = new URL(location.pathname, location.origin);
            url.hash = "room=" + s.join.invite;
            if (this.link.value !== url.href) this.link.value = url.href;
        }
        const peers = s?.peers ?? [];
        const members = JSON.stringify(peers.map(p => [p.seat, p.login]));
        if (members !== this.lastMembers) {
            this.lastMembers = members;
            this.list.replaceChildren(...peers.map(p => {
                const li = h("li", "", name(p) + (p.seat === s?.join.seat ? " " + t("(you)") : ""));
                li.style.setProperty("--participant", colour(p.seat));
                return li;
            }));
        }
        const cursors = JSON.stringify([s?.online, peers]);
        if (cursors !== this.lastCursors) { this.lastCursors = cursors; this.map.drawOverlay(); }
        const note = this.error || (s && !s.online ? roomMessage(s.failure) : s?.notice ? t(s.notice) : "");
        if (note !== this.lastNotice || this.noticeVersion !== (s?.noticeVersion ?? 0)) {
            this.noticeVersion = s?.noticeVersion ?? 0;
            this.lastNotice = note; setText(this.feedback, note);
            if (note && !this.box.open) showToast(note);
        }
    }
}

