import { expect, test } from "bun:test";
import { idSpace } from "./id-space.ts";

// Each key is the first 16 hex characters of `printf '<host>:<port><path>' | shasum -a 256`.
test.each([
	["https://music.example.net/navidrome", "af2897926033571d", "music.example.net:443/navidrome"],
	["https://music.example.net", "0a495a1dd857cac7", "music.example.net:443"],
	["http://192.168.1.10:4533/", "009647ca5067acfd", "192.168.1.10:4533"],
	["http://music.example.net:8443/a/b/", "4caa11400a5833c2", "music.example.net:8443/a/b"],
	["http://[::1]:4533", "cfab7485dda9acbd", "[::1]:4533"],
])("%s is in the ID space subsonic:%s, the hash of %s", (serverUrl, key) => {
	expect(idSpace(serverUrl)).toBe(`subsonic:${key}`);
});

test.each([
	["the scheme", "http://music.example.net:443/navidrome"],
	["the host's case", "https://MUSIC.Example.net/navidrome"],
	["a trailing slash", "https://music.example.net/navidrome/"],
	["a stated default port", "https://music.example.net:443/navidrome"],
	["a query or fragment", "https://music.example.net/navidrome?u=me#top"],
])("%s doesn't change a server's ID space", (_, serverUrl) => {
	expect(idSpace(serverUrl)).toBe(idSpace("https://music.example.net/navidrome"));
});

test.each([
	["port", "https://music.example.net:8443/navidrome"],
	["path", "https://music.example.net/other"],
	["host", "https://music.example.org/navidrome"],
])("another %s is another ID space", (_, serverUrl) => {
	expect(idSpace(serverUrl)).not.toBe(idSpace("https://music.example.net/navidrome"));
});
