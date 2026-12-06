-- A v1 install whose applets run Spotify to Spotify (spec #183, ADR-0017 §5): a playlists-mode
-- input with a blank filter, one with a filter, and two saved-mode inputs, one untitled; outputs
-- with each `existing_playlists` value. v1 kept one `plugins` row per plugin version, so `spotify`
-- 0.5 holds `Public` and 0.3 `Private`, and each output takes its own version's. v1's form posted
-- every input field whatever the `mode`, so a saved-mode input can carry a stale `filter`.
CREATE TABLE ultrasonics (key TEXT, value TEXT);
INSERT INTO ultrasonics (key, value) VALUES
	('version', '1.1.0'),
	('config_dir', '/app/config'),
	('new_install', '0'),
	('api_url', 'https://ultrasonics-api.example/api/'),
	('trigger_poll', '120');

CREATE TABLE plugins (id INTEGER PRIMARY KEY, plugin TEXT, version FLOAT, settings TEXT);
INSERT INTO plugins (plugin, version, settings) VALUES
	('spotify', '0.3', '{''auth'': ''{"refresh_token": "SPOTIFY-OLD-TOKEN-4b1e"}'', ''fuzzy_ratio'': '''', ''created_playlists'': ''Private''}'),
	('spotify', '0.5', '{''auth'': ''{"refresh_token": "SPOTIFY-TOKEN-9d03"}'', ''fuzzy_ratio'': ''85'', ''created_playlists'': ''Public''}');

CREATE TABLE applets (id TEXT PRIMARY KEY, lastrun TEXT, data TEXT);
INSERT INTO applets (id, lastrun, data) VALUES
	('s1', 'False', '{''applet_name'': ''Everything'', ''applet_id'': ''s1'', ''inputs'': [{''plugin'': ''spotify'', ''version'': ''0.5'', ''data'': {''mode'': ''playlists'', ''filter'': '''', ''playlist_title'': ''''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''spotify'', ''version'': ''0.5'', ''data'': {''existing_playlists'': ''Append''}}], ''triggers'': []}'),
	('s2', 'False', '{''applet_name'': ''Disco'', ''applet_id'': ''s2'', ''inputs'': [{''plugin'': ''spotify'', ''version'': ''0.5'', ''data'': {''mode'': ''playlists'', ''filter'': ''nu_disco|2020$'', ''playlist_title'': ''''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''spotify'', ''version'': ''0.5'', ''data'': {''existing_playlists'': ''Update''}}], ''triggers'': []}'),
	('s3', 'True', '{''applet_name'': ''Saved'', ''applet_id'': ''s3'', ''inputs'': [{''plugin'': ''spotify'', ''version'': ''0.5'', ''data'': {''mode'': ''saved'', ''filter'': ''left over'', ''playlist_title'': ''Fresh saves''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''spotify'', ''version'': ''0.3'', ''data'': {''existing_playlists'': ''Append''}}], ''triggers'': []}'),
	('s4', 'True', '{''applet_name'': ''Saved, untitled'', ''applet_id'': ''s4'', ''inputs'': [{''plugin'': ''spotify'', ''version'': ''0.3'', ''data'': {''mode'': ''saved'', ''filter'': '''', ''playlist_title'': ''''}}], ''modifiers'': [], ''outputs'': [{''plugin'': ''spotify'', ''version'': ''0.3'', ''data'': {''existing_playlists'': ''Update''}}], ''triggers'': []}');
