// Applied in order, only append to this list. Two requests can run the same one
// at the same time, so every statement must be safe to repeat.
const migrations = [
	[
		"CREATE TABLE IF NOT EXISTS explorer_files(bucket TEXT,key TEXT,folded TEXT,size INTEGER,uploaded INTEGER,cycle TEXT,PRIMARY KEY(bucket,key))",
		"CREATE TABLE IF NOT EXISTS explorer_cursors(bucket TEXT PRIMARY KEY,cursor TEXT,cycle TEXT)",
		"CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY,bucket TEXT NOT NULL,key TEXT NOT NULL,expires_at INTEGER,password_hash TEXT,max_downloads INTEGER NOT NULL DEFAULT 0,downloads INTEGER NOT NULL DEFAULT 0,created_by TEXT NOT NULL,created_at INTEGER NOT NULL)",
		"CREATE INDEX IF NOT EXISTS shares_by_bucket ON shares(bucket,created_at,id)",
		"CREATE TABLE IF NOT EXISTS share_attempts(share TEXT,ip TEXT,count INTEGER NOT NULL,reset_at INTEGER NOT NULL,PRIMARY KEY(share,ip))",
		"CREATE TABLE IF NOT EXISTS notes(bucket TEXT,key TEXT,etag TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,folded TEXT NOT NULL,tags TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(bucket,key))",
		"CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY,bucket TEXT NOT NULL,key TEXT NOT NULL,etag TEXT NOT NULL,size INTEGER NOT NULL,video INTEGER NOT NULL,taken INTEGER NOT NULL,width INTEGER,height INTEGER,orientation INTEGER NOT NULL DEFAULT 1,thumb INTEGER NOT NULL DEFAULT 0,cycle TEXT,UNIQUE(bucket,key))",
		"CREATE INDEX IF NOT EXISTS photos_by_date ON photos(bucket,taken,id)",
		"CREATE TABLE IF NOT EXISTS photo_folders(bucket TEXT,folder TEXT,PRIMARY KEY(bucket,folder))",
		"CREATE TABLE IF NOT EXISTS photo_favorites(photo TEXT,user TEXT,PRIMARY KEY(photo,user))",
		"CREATE TABLE IF NOT EXISTS albums(id TEXT PRIMARY KEY,bucket TEXT NOT NULL,name TEXT NOT NULL,created_by TEXT NOT NULL,created_at INTEGER NOT NULL)",
		"CREATE TABLE IF NOT EXISTS album_photos(album TEXT,photo TEXT,added INTEGER NOT NULL,PRIMARY KEY(album,photo))",
	],
	["CREATE TABLE IF NOT EXISTS revoked_shares(id TEXT PRIMARY KEY)"],
	[
		"CREATE TABLE IF NOT EXISTS tokens(id TEXT PRIMARY KEY,hash TEXT NOT NULL UNIQUE,name TEXT NOT NULL,user TEXT NOT NULL,role TEXT NOT NULL,bucket TEXT NOT NULL,prefix TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER,used_at INTEGER)",
		"CREATE INDEX IF NOT EXISTS tokens_by_user ON tokens(user,created_at)",
	],
	[
		"CREATE TABLE IF NOT EXISTS file_marks(user TEXT,bucket TEXT,key TEXT,starred INTEGER NOT NULL DEFAULT 0,opened INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(user,bucket,key))",
		"CREATE INDEX IF NOT EXISTS marks_by_key ON file_marks(bucket,key)",
		"CREATE INDEX IF NOT EXISTS shares_by_key ON shares(bucket,key)",
	],
];

export async function migrate(db: D1Database) {
	const read = () =>
		db
			.prepare("SELECT value FROM explorer_meta WHERE name='schema'")
			.first<{ value: string }>();
	const row = await read().catch((error) => {
		if (/no such table/i.test(String(error))) return null;
		throw error;
	});
	for (let i = Number(row?.value ?? 0); i < migrations.length; i++)
		// A batch is a transaction, a failed migration leaves nothing behind
		await db.batch(
			[
				"CREATE TABLE IF NOT EXISTS explorer_meta(name TEXT PRIMARY KEY,value TEXT)",
				...migrations[i],
				`INSERT INTO explorer_meta VALUES('schema','${i + 1}') ON CONFLICT(name) DO UPDATE SET value=max(CAST(value AS INTEGER),${i + 1})`,
			].map((sql) => db.prepare(sql)),
		);
}
