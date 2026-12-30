// The GitHub login the app holds: a token, and whose it is. It is kept in a
// file that only the system's own keeper of secrets can open (the Keychain on
// a Mac). Where there is none, it lasts as long as the app runs.

import { safeStorage } from "electron";
import { readFile, rm, writeFile } from "node:fs/promises";

import { isToken } from "./github-login.ts";

export interface Login {
  readonly token: string;
  /** The account's name on GitHub. */
  readonly login: string;
}

export class Account {
  readonly #path: string;
  #login: Login | null = null;

  constructor(path: string) {
    this.#path = path;
  }

  /** Reads what an earlier run kept. Once, after the app is ready. */
  async load(): Promise<void> {
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
      const { result } = await safeStorage.decryptStringAsync(await readFile(this.#path));
      const { token, login } = JSON.parse(result) as Record<string, unknown>;
      if (typeof token === "string" && isToken(token) && typeof login === "string") this.#login = { token, login };
    } catch {
      // No file yet, or one this account's secrets cannot open: signed out.
    }
  }

  read(): Login | null {
    return this.#login;
  }

  async save(login: Login): Promise<void> {
    this.#login = login;
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
      await writeFile(this.#path, await safeStorage.encryptStringAsync(JSON.stringify(login)), { mode: 0o600 });
    } catch (error) {
      console.error(error);
    }
  }

  async clear(): Promise<void> {
    this.#login = null;
    await rm(this.#path, { force: true });
  }
}
