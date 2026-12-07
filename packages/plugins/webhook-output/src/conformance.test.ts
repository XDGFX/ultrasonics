// The conformance song dict's two playlists with songs make a 680-byte body, about 170 bytes a song.
import { afterAll } from "bun:test";
import { runConformance } from "@ultrasonics/plugin-sdk/conformance";
import { startFakeReceiver } from "../test/fake-receiver.ts";
import webhookOutput from "./index.ts";

const receiver = startFakeReceiver();
afterAll(() => receiver.stop());

runConformance(webhookOutput, {
	instanceSettings: {
		outputs: {
			valid: [
				{ url: `${receiver.origin}/hooks/ultrasonics` },
				{ url: "https://example.net/hooks" },
				{ url: "http://192.168.1.10:9000/hooks/ultrasonics?token=abc#ignored" },
			],
			invalid: [
				{ url: "" },
				{ url: "ftp://192.168.1.10/hooks" },
				{ url: "not a url" },
				{ url: "http://user:pass@192.168.1.10:9000/hooks" },
			],
		},
	},
	credentials: { signingSecret: "a-test-secret-of-32-characters!!" },
});
