/** Where Ori keeps databases it creates or is given: this directory on this host, wherever the add happens. */
export const DATABASE_HOME_HOST = process.env.ORI_DB_HOST ?? "my-server";
export const DATABASE_HOME_ROOT = process.env.ORI_DB_ROOT ?? "/var/lib/ori/db";
