import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

// Interactive credentials last for this one verification only.
export async function promptAccounts(destination) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error("Interactive terminal required");
  console.log(
    "Checking dedicated buyer, approved seller and administrator accounts on " +
      destination,
  );
  console.log("Passwords will be hidden.");
  let hidden = false;
  const output = new Writable({
    write(data, _enc, done) {
      if (!hidden) process.stdout.write(data);
      done();
    },
  });
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  const cancel = new AbortController();
  rl.on("SIGINT", () => cancel.abort());
  rl.on("close", () => cancel.abort());
  const values = {};
  try {
    for (const role of ["buyer", "seller", "admin"]) {
      const key = "RELEASE_" + role.toUpperCase();
      const email = (
        await rl.question(role + " email > ", { signal: cancel.signal })
      ).trim();
      process.stdout.write(role + " password > ");
      hidden = true;
      const password = await rl.question("", { signal: cancel.signal });
      hidden = false;
      process.stdout.write("\n");
      if (!email || !password) throw new Error("Missing credentials");
      values[key + "_EMAIL"] = email;
      values[key + "_PASSWORD"] = password;
    }
    return values;
  } finally {
    rl.close();
    output.end();
    if (hidden) process.stdout.write("\n");
  }
}
