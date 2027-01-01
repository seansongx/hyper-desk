// 假的官网（8701）和 GitHub（8702）。行为由 state.json 决定，每次请求都重新读。
import { createServer } from "node:http";
import { appendFileSync, readFileSync } from "node:fs";

const dir = process.argv[2];
const read = (name) => readFileSync(`${dir}/${name}`);

for (const [name, port] of [
  ["site", 8701],
  ["github", 8702],
]) {
  createServer((request, response) => {
    const mode = JSON.parse(read("state.json"))[name];
    const isPackage = request.url.endsWith(".exe");
    appendFileSync(`${dir}/requests.log`, `${name} ${mode} ${request.url}\n`);
    const fail = (code) => response.writeHead(code).end();
    if (mode === "down") return fail(500);
    if (isPackage) {
      if (mode === "no-package") return fail(500);
      const bytes = read("new-setup.exe");
      if (mode === "tampered") bytes[bytes.length - 1] ^= 1;
      return response
        .writeHead(200, { "Content-Length": bytes.length })
        .end(bytes);
    }
    const entry = {
      signature: read("new-setup.exe.sig").toString().trim(),
      url: `http://127.0.0.1:${port}/HyperDesk_9.0.1_x64-setup.exe`,
    };
    const body = {
      version: "9.0.1",
      notes: "test",
      pub_date: "2027-01-01T00:00:00Z",
    };
    Object.assign(
      body,
      name === "site" ? entry : { platforms: { "windows-x86_64": entry } },
    );
    response
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(body));
  }).listen(port, "127.0.0.1");
}
