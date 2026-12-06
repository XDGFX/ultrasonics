-- A v1 install on the `master` image, which ships the legacy `plex` 0.1 beside an unconfigured
-- `plex beta` 1.0. The legacy input ran `re.match(filter, name, re.IGNORECASE)`, which is anchored
-- at the start of the title: `disco` read "Disco 2010" and never "nu_disco".
CREATE TABLE ultrasonics (key TEXT, value TEXT);
INSERT INTO ultrasonics (key, value) VALUES ('version', '1.1.0');

CREATE TABLE plugins (id INTEGER PRIMARY KEY, plugin TEXT, version FLOAT, settings TEXT);
INSERT INTO plugins (plugin, version, settings) VALUES
	('plex', '0.1', '{''plex_prepend'': '''', ''ultrasonics_prepend'': '''', ''server_url'': ''http://plex.lan:32400'', ''check_ssl'': ''Yes'', ''plex_token'': ''PLEX-MATCH-TOKEN-4d02''}'),
	('plex beta', '1.0', NULL);

CREATE TABLE applets (id TEXT PRIMARY KEY, lastrun TEXT, data TEXT);
INSERT INTO applets (id, lastrun, data) VALUES
	('g1', 'False', '{''applet_name'': ''Legacy disco'', ''applet_id'': ''g1'', ''inputs'': [{''plugin'': ''plex'', ''version'': ''0.1'', ''data'': {''section_id'': ''Music [3]'', ''filter'': ''disco''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}'),
	('g2', 'False', '{''applet_name'': ''Legacy 2020'', ''applet_id'': ''g2'', ''inputs'': [{''plugin'': ''plex'', ''version'': ''0.1'', ''data'': {''section_id'': ''Music [3]'', ''filter'': ''2020$''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}');
