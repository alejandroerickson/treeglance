// What the desktop app adds to the page. In a browser there is none of it,
// and `appBridge` is null. The app's side is desktop/src/preload.ts; this
// file is the contract between the two.

import type { ThemeChoice } from "./look.ts";

export interface AppLogin {
  readonly signedIn: boolean;
  /** Whose login it is on GitHub, "" when signed out. */
  readonly login: string;
  /** False in a build that can only take a token. */
  readonly canUseBrowser: boolean;
  /**
   * GitHub's page where the person chooses which repositories Tree Glance may
   * read. "" when the login is a token somebody pasted, which reads what it
   * reads, or when nobody is signed in.
   */
  readonly installAddress: string;
}

/**
 * Whether the person let Tree Glance into any repositories on GitHub. That is
 * a step of its own there, after signing in: "none" until it is done.
 * "unknown" when GitHub does not say, or the login is a token somebody pasted.
 */
export type AppAccess = "some" | "none" | "unknown";

/** `userCode` is what the person types on GitHub. */
export type SignInStart = { readonly kind: "code"; readonly userCode: string } | { readonly kind: "problem"; readonly message: string };

/** After "signedIn" the app reloads every window. */
export type SignInEnd = { readonly kind: "signedIn" } | { readonly kind: "cancelled" } | { readonly kind: "problem"; readonly message: string };

export interface AppBridge {
  /** Where a dropped folder is on this computer, which a browser does not say. */
  readonly pathOf: (file: File) => string;
  readonly login: () => Promise<AppLogin>;
  /** Asks GitHub, so it takes a moment and is not asked more than every few seconds. */
  readonly access: () => Promise<AppAccess>;
  /** Asks GitHub for a code to type on its website. */
  readonly startSignIn: () => Promise<SignInStart>;
  /** Copies the code and opens GitHub's page for it in the person's browser. */
  readonly openSignInPage: () => void;
  /** Waits until the person has typed the code, or it has run out. */
  readonly finishSignIn: () => Promise<SignInEnd>;
  readonly cancelSignIn: () => void;
  readonly useToken: (token: string) => Promise<SignInEnd>;
  /** Makes the window's own frame match the page; `ground` is the page's background as #rrggbb. */
  readonly setLook: (choice: ThemeChoice, ground: string) => void;
  /** Hears of a folder that was chosen in the app's menu. */
  readonly onOpenFolder: (listener: (folder: string) => void) => void;
}

export const appBridge: AppBridge | null = (globalThis as { readonly treeGlanceApp?: AppBridge }).treeGlanceApp ?? null;
