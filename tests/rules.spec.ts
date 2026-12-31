import { expect, test } from "@playwright/test";

test("verified defaults can be revealed without hiding conflicting rules", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        async invoke(cmd: string, { id }: { id?: string } = {}) {
          if (cmd === "list_vms")
            return ["protected", "blocked", "check"].map((name) => ({
              name,
              id: name,
              switches: ["Test"],
              state: "Running",
            }));
          if (cmd !== "read_rules") throw "Unexpected command";
          const deny = {
            action: "Deny",
            direction: "Outbound",
            weight: 1,
            local: "Any",
            remote: "Any",
            lp: "Any",
            port: "Any",
            protocol: "Any",
            stateful: false,
            isolation: 0,
          };
          const rules = [
            { ...deny, direction: "Inbound" },
            deny,
            {
              ...deny,
              weight: 500,
              action: "Allow",
              protocol: "17",
              lp: "68",
              port: "67",
              remote: "10.0.0.1",
            },
          ];
          if (id !== "blocked")
            for (const protocol of ["TCP", "UDP"])
              rules.push({
                ...deny,
                weight: protocol === "TCP" ? 102 : 101,
                stateful: true,
                action: "Allow",
                protocol,
                lp: "Any",
                port: "8388",
                remote: "192.0.2.1",
              });
          if (id === "check")
            rules.push(
              { ...rules[2], remote: "8.8.8.8", weight: 401 },
              { ...deny, remote: "192.0.2.0/24", weight: 70 },
              { ...rules[2], remote: "10.0.0.2", weight: 500 },
            );
          return {
            status: id,
            reason: "test",
            endpoints: id === "blocked" ? [] : ["192.0.2.1:8388"],
            adapters: [{ id: "nic", connected: true, rules, basic: [] }],
          };
        },
      },
    });
  });
  await page.goto("/");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(page.getByText("10.0.0.1")).toHaveCount(0);
  await page.getByText("显示默认规则（3）").click();
  await expect(rows).toHaveCount(5);
  await expect(page.getByText("10.0.0.1")).toBeVisible();
  await page.getByText("收起默认规则（3）").click();
  await expect(rows).toHaveCount(2);
  await page.getByText("blocked", { exact: true }).click();
  await expect(page.getByText(/仅有默认规则/)).toBeVisible();
  await page.getByText("check", { exact: true }).click();
  await expect(rows).toHaveCount(6);
  await expect(page.getByText("8.8.8.8")).toBeVisible();
  await expect(page.getByText("192.0.2.0/24")).toBeVisible();
  await expect(page.getByText("10.0.0.2")).toBeVisible();
  await page.getByText("显示默认规则（2）").click();
  await expect(rows).toHaveCount(8);
  await expect(page.getByRole("button", { name: "完全开放" })).toBeEnabled();
});
