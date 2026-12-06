import { afterAll } from "bun:test";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import { fakePassword, fakeUsername, startFakeSubsonic } from "../test/fake-subsonic.ts";
import subsonic from "./index.ts";

const server = startFakeSubsonic();
afterAll(() => server.stop());

runConformance(subsonic, {
	instanceSettings: {
		inputs: {
			valid: [
				{ source: "all" },
				{ source: "all", exclude: "Recently Added, Radio*" },
				{ source: "chosen", playlists: "Gym*, Road trip" },
			],
			invalid: [
				{ source: "chosen", playlists: " " },
				{ source: "chosen", playlists: " , " },
				{ source: "starred" },
			],
		},
		outputs: {
			valid: [{}, { existing: "update" }],
			invalid: [{ existing: "replace" }],
		},
	},
	credentials: { serverUrl: server.url, username: fakeUsername, secret: fakePassword },
});
