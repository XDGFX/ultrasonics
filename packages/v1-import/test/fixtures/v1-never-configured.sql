-- A v1 install set up at 1.0.0-rc.1 and upgraded with Spotify, Deezer and `fixture sink` never
-- configured. A fresh `plugins` row has `settings` NULL. When v1's `plugin_gather` meets a newer
-- version of a plugin it copies the older row's settings across with `dbp.set(title, version, None)`,
-- which stores `str(None)`: the text `None`.
CREATE TABLE ultrasonics (key TEXT, value TEXT);
INSERT INTO ultrasonics (key, value) VALUES ('version', '1.0.0-rc.1');

CREATE TABLE plugins (id INTEGER PRIMARY KEY, plugin TEXT, version FLOAT, settings TEXT);
INSERT INTO plugins (plugin, version, settings) VALUES
	('spotify', '0.3', NULL),
	('deezer', '0.2', NULL),
	('fixture sink', '0.9', NULL),
	('fixture source', '1.0', '{''region'': ''au''}'),
	('spotify', '0.5', 'None'),
	('deezer', '0.3', 'None'),
	('fixture sink', '1.0', 'None');

CREATE TABLE applets (id TEXT PRIMARY KEY, lastrun TEXT, data TEXT);
INSERT INTO applets (id, lastrun, data) VALUES
	('n1', 'False', '{''applet_name'': ''Local only'', ''applet_id'': ''n1'', ''inputs'': [{''plugin'': ''fixture source'', ''version'': ''1.0'', ''data'': {''playlist'': ''Mix'', ''filter'': ''''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}');
