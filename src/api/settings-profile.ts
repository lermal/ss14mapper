import { STORAGE_KEY } from "../editor/keymap";
import { storageKey as categoriesKey } from "../ui/categories";

export type SyncStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
export const SYNC_STATE = "ss14mapper.sync";
export const ACTIVE_PROFILE = "ss14mapper.settings.active";

/** Give the palette, keymap and sync engine the same view of one owner's storage. */
export class SettingsProfile {
    user: number | null = null;
    private readonly legacyOwner: number | null | undefined;

    constructor(private readonly area: SyncStorage | null) {
        try {
            const raw = area?.getItem(SYNC_STATE);
            const owner = raw ? JSON.parse(raw)?.user : null;
            this.legacyOwner = raw && !Number.isSafeInteger(owner) ? undefined : owner;
        } catch {
            this.legacyOwner = undefined;
        }
    }

    private get prefix(): string {
        return this.user === this.legacyOwner ? "" : `ss14mapper.profile.${this.user ?? "guest"}.`;
    }

    select(user: number | null, announce = true): void {
        this.user = user;
        if (announce) this.area?.setItem(ACTIVE_PROFILE, String(user ?? "guest"));
    }

    current(user: number): boolean {
        return this.user === user && (!this.area || this.area.getItem(ACTIVE_PROFILE) === String(user));
    }

    guest(): SettingsProfile {
        return new SettingsProfile(this.area);
    }

    localKey(key: string): string | null {
        if (!key.startsWith(this.prefix)) return null;
        const name = key.slice(this.prefix.length);
        return name === STORAGE_KEY || name === SYNC_STATE || name.startsWith(categoriesKey("")) ? name : null;
    }

    get length(): number { return this.area?.length ?? 0; }
    key(i: number): string | null {
        const key = this.area?.key(i);
        return key ? this.localKey(key) : null;
    }
    getItem(key: string): string | null { return this.area?.getItem(this.prefix + key) ?? null; }
    setItem(key: string, value: string): void { this.area?.setItem(this.prefix + key, value); }
    removeItem(key: string): void { this.area?.removeItem(this.prefix + key); }
}
