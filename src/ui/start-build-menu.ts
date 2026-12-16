import { language, t } from "../i18n";
import { h, icon, ICON } from "./icons";
import type { Fork } from "./shell";

const PAGE_SIZE = 50;

export class StartBuildMenu {
    private readonly panel = h("div", "st-build-menu");
    private readonly search = h("input", "st-build-search");
    private readonly list = h("div", "st-build-list");
    private readonly empty = h("p", "st-build-empty");
    private readonly more = h("button", "st-build-more", t("Show more"));
    private readonly label: HTMLElement;
    private forks: Fork[] = [];
    private recentIds: string[] = [];
    private current = "";
    private active = -1;
    private limit = PAGE_SIZE;
    private rows: HTMLElement[] = [];

    constructor(private readonly trigger: HTMLButtonElement, private readonly choose: (id: string) => void, local: () => void, private readonly add?: () => void) {
        this.label = trigger.querySelector("span")!;
        trigger.append(icon(ICON.chevronDown, 14));
        this.panel.id = "start-build-menu";
        this.panel.hidden = true;
        this.list.id = "start-build-results";
        this.list.setAttribute("role", "listbox");
        this.list.setAttribute("aria-label", t("Build"));
        this.search.placeholder = t("Find a build");
        this.search.setAttribute("aria-label", this.search.placeholder);
        this.search.setAttribute("role", "combobox");
        this.search.setAttribute("aria-autocomplete", "list");
        this.search.setAttribute("aria-controls", this.list.id);
        this.search.setAttribute("aria-expanded", "true");
        this.search.autocomplete = "off";
        this.empty.setAttribute("role", "status");
        this.more.type = "button";
        this.more.onclick = () => {
            const next = this.rows.length;
            this.limit += PAGE_SIZE;
            this.render();
            this.search.focus();
            this.highlight(next);
        };
        this.panel.append(this.search, this.list, this.empty, this.more);
        const folder = h("button", "st-add", t("Open local build folder…"));
        folder.type = "button";
        folder.onclick = () => { this.close(true); local(); };
        this.panel.append(folder);
        if (add) {
            const action = h("button", "st-add", t("Add build"));
            action.type = "button";
            action.prepend(icon(ICON.plus, 16));
            action.onclick = () => { this.close(true); add(); };
            this.panel.append(action);
        }
        trigger.after(this.panel);
        trigger.onclick = () => this.panel.hidden ? this.open() : this.close(true);
        trigger.onkeydown = e => {
            if (e.key === "ArrowDown") { e.preventDefault(); this.open(); }
        };
        this.search.oninput = () => { this.limit = PAGE_SIZE; this.render(); };
        this.search.onkeydown = e => {
            if (e.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next = this.active + (e.key === "ArrowDown" ? 1 : -1);
                if (next === this.rows.length && !this.more.hidden) {
                    this.limit += PAGE_SIZE;
                    this.render();
                }
                this.highlight(next);
            } else if (e.key === "Enter") {
                e.preventDefault();
                this.rows[Math.max(0, this.active)]?.click();
            }
        };
        this.panel.onkeydown = e => {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.close(true); }
        };
        const dismissOutside = (e: Event) => {
            if (!this.panel.hidden && !this.panel.contains(e.target as Node) && !trigger.contains(e.target as Node)) this.close(false);
        };
        document.addEventListener("pointerdown", dismissOutside);
        document.addEventListener("focusin", dismissOutside);
    }

    setForks(forks: Fork[], current: string): void {
        this.forks = [...forks].sort((a, b) => a.name.localeCompare(b.name, language()));
        this.trigger.disabled = false;
        this.setCurrent(current);
    }

    setCurrent(id: string): void {
        this.current = id;
        this.label.textContent = this.forks.find(f => f.id === id)?.name ?? t("Choose a build");
        if (!this.panel.hidden) this.render();
    }

    setRecent(ids: string[]): void {
        this.recentIds = [...new Set(ids)];
        if (!this.panel.hidden) this.render();
    }

    private open(): void {
        this.search.value = "";
        this.limit = PAGE_SIZE;
        this.panel.hidden = false;
        this.trigger.setAttribute("aria-expanded", "true");
        this.render();
        this.search.focus();
    }

    private close(restoreFocus: boolean): void {
        this.panel.hidden = true;
        this.trigger.setAttribute("aria-expanded", "false");
        if (restoreFocus) this.trigger.focus();
    }

    private render(): void {
        const query = this.search.value.trim().toLowerCase();
        const matches = this.forks.filter(f => !query || (f.name + " " + f.id).toLowerCase().includes(query));
        const recent: Fork[] = [];
        if (!query) {
            const byId = new Map(matches.map(f => [f.id, f]));
            for (const id of this.recentIds) {
                const f = byId.get(id);
                if (f) recent.push(f);
                if (recent.length === 3) break;
            }
        }
        this.list.replaceChildren();
        this.rows = [];
        this.active = -1;
        this.search.removeAttribute("aria-activedescendant");
        const group = (forks: Fork[], title?: string) => {
            if (!forks.length) return;
            const section = h("div");
            if (title) {
                section.setAttribute("role", "group");
                section.setAttribute("aria-label", title);
                const heading = h("div", "st-build-group", title);
                heading.setAttribute("aria-hidden", "true");
                section.append(heading);
            }
            for (const f of forks) {
                const row = h("div", "st-build-option");
                row.id = "start-build-option-" + this.rows.length;
                row.setAttribute("role", "option");
                row.setAttribute("aria-selected", String(f.id === this.current));
                if (f.id === this.current) row.append(icon(ICON.check, 14));
                row.append(h("span", "", f.name));
                row.title = f.name;
                row.onclick = () => { this.close(true); this.choose(f.id); };
                this.rows.push(row);
                section.append(row);
            }
            this.list.append(section);
        };
        group(recent, t("From recent maps"));
        group(matches.filter(f => !recent.includes(f)).slice(0, this.limit - recent.length), recent.length ? t("All builds") : undefined);
        this.empty.hidden = matches.length > 0;
        this.empty.textContent = query ? t("No matches") : t("No builds available. Try reloading the page.");
        this.more.hidden = matches.length <= this.limit;
        this.list.scrollTop = 0;
        if (query && this.rows.length) this.highlight(0);
    }

    private highlight(index: number): void {
        if (!this.rows.length) return;
        this.rows[this.active]?.classList.remove("active");
        this.active = Math.max(0, Math.min(index, this.rows.length - 1));
        const row = this.rows[this.active]!;
        row.classList.add("active");
        this.search.setAttribute("aria-activedescendant", row.id);
        const bounds = this.list.getBoundingClientRect();
        const option = row.getBoundingClientRect();
        if (option.bottom > bounds.bottom) this.list.scrollTop += option.bottom - bounds.bottom;
        else if (option.top < bounds.top) this.list.scrollTop += option.top - bounds.top;
    }
}
