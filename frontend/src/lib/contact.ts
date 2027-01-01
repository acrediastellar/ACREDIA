/**
 * Single source of truth for Acredia's public contact details.
 *
 * Legal pages, the site footer and support copy all read from here so the
 * address only ever has to change in one place.
 */

/** Primary public inbox — support, privacy, legal and security reports. */
export const CONTACT_EMAIL = 'acredia.stellar@gmail.com';

/** `mailto:` href for the primary inbox. */
export const CONTACT_MAILTO = `mailto:${CONTACT_EMAIL}`;

/** Acredia's X account: footer, contact page and the `twitter:site` tag. */
export const X_HANDLE = '@acrediastellar';

export const X_URL = `https://x.com/${X_HANDLE.slice(1)}`;
