-- A v1 install that moved from `master` to 1.2.0, where the legacy plugin became `plex legacy` 0.1
-- and the name `plex` went to the new 1.0 plugin. v1 ran a component by its plugin name alone, so a
-- `plex` 0.1 input saved before the move ran the legacy plugin's `re.match` on `master` and the new
-- plugin's `re.search` on 1.2.0. A `plex legacy` input only ever ran `re.match`.
CREATE TABLE ultrasonics (key TEXT, value TEXT);
INSERT INTO ultrasonics (key, value) VALUES ('version', '1.1.0');

CREATE TABLE plugins (id INTEGER PRIMARY KEY, plugin TEXT, version FLOAT, settings TEXT);
INSERT INTO plugins (plugin, version, settings) VALUES
	('plex', '0.1', '{''plex_prepend'': '''', ''ultrasonics_prepend'': '''', ''server_url'': ''http://plex.lan:32400'', ''check_ssl'': ''Yes'', ''plex_token'': ''PLEX-MOVED-TOKEN-8e15''}'),
	('plex', '1.0', NULL),
	('plex legacy', '0.1', '{''plex_prepend'': '''', ''ultrasonics_prepend'': '''', ''server_url'': ''http://plex.lan:32400'', ''check_ssl'': ''Yes'', ''plex_token'': ''PLEX-MOVED-TOKEN-8e15''}');

CREATE TABLE applets (id TEXT PRIMARY KEY, lastrun TEXT, data TEXT);
INSERT INTO applets (id, lastrun, data) VALUES
	('r1', 'False', '{''applet_name'': ''Renamed legacy disco'', ''applet_id'': ''r1'', ''inputs'': [{''plugin'': ''plex legacy'', ''version'': ''0.1'', ''data'': {''section_id'': ''Music [3]'', ''filter'': ''disco''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}'),
	('r2', 'False', '{''applet_name'': ''Surviving disco'', ''applet_id'': ''r2'', ''inputs'': [{''plugin'': ''plex'', ''version'': ''0.1'', ''data'': {''section_id'': ''Music [3]'', ''filter'': ''disco''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}'),
	('r3', 'False', '{''applet_name'': ''Surviving anchored'', ''applet_id'': ''r3'', ''inputs'': [{''plugin'': ''plex'', ''version'': ''0.1'', ''data'': {''section_id'': ''Music [3]'', ''filter'': ''^disco''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''fixture sink'', ''version'': ''1.0'', ''data'': {''library'': ''Music''}}], ''triggers'': []}');
