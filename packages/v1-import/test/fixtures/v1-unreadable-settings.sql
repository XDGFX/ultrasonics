-- A v1 install whose saved plugin settings are damaged three ways: for `fixture source`, which the
-- importer tests map; for `deezer`, which v2 dropped; and for `homebrew`, which nothing maps.
CREATE TABLE ultrasonics (key TEXT, value TEXT);
INSERT INTO ultrasonics (key, value) VALUES ('version', '1.1.0');

CREATE TABLE plugins (id INTEGER PRIMARY KEY, plugin TEXT, version FLOAT, settings TEXT);
INSERT INTO plugins (plugin, version, settings) VALUES
	('fixture source', '1.0', '{''region'': datetime(2021, 3, 1)}'),
	('fixture sink', '1.0', NULL),
	('deezer', '0.4', '{''auth'': ''access_token=DEEZER-TOKEN-5a8b'),
	('homebrew', '0.2', '[''/music''');

CREATE TABLE applets (id TEXT PRIMARY KEY, lastrun TEXT, data TEXT);
INSERT INTO applets (id, lastrun, data) VALUES
	('u1', 'False', '{''applet_name'': ''Mix to library'', ''applet_id'': ''u1'', ''inputs'': [{''plugin'': ''fixture source'', ''version'': ''1.0'', ''data'': {''playlist'': ''Mix'', ''filter'': ''''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}');
