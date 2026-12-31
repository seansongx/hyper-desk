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
            {
              ...deny,
              weight: 501,
              action: "Allow",
              protocol: "UDP",
              lp: "68",
              port: "67",
              remote: "172.16.0.0/12",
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

  // protected VM
  await page
    .locator("tr", { hasText: "protected" })
    .getByRole("button", { name: "更多" })
    .click();
  await page.getByRole("menuitem", { name: "出站 IP" }).click();
  let dialog = page.getByRole("dialog", { name: /protected · 出站 IP 设置/ });
  await dialog.getByRole("button", { name: /查看底层 ACL 规则/ }).click();
  let rows = dialog.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(dialog.getByText("10.0.0.1")).toHaveCount(0);
  await expect(dialog.getByText("172.16.0.0/12")).toHaveCount(0);
  await dialog.getByText("显示默认规则（4）").click();
  await expect(rows).toHaveCount(6);
  await expect(dialog.getByText("10.0.0.1")).toBeVisible();
  await expect(dialog.getByText("172.16.0.0/12")).toBeVisible();
  await dialog.getByText("收起默认规则（4）").click();
  await expect(rows).toHaveCount(2);
  await dialog.getByRole("button", { name: "关闭" }).click();

  // blocked VM
  await page
    .locator("tr", { hasText: "blocked" })
    .getByRole("button", { name: "更多" })
    .click();
  await page.getByRole("menuitem", { name: "出站 IP" }).click();
  dialog = page.getByRole("dialog", { name: /blocked · 出站 IP 设置/ });
  await dialog.getByRole("button", { name: /查看底层 ACL 规则/ }).click();
  await expect(dialog.getByText(/仅有默认规则/)).toBeVisible();
  await dialog.getByRole("button", { name: "关闭" }).click();

  // check VM
  await page
    .locator("tr", { hasText: "check" })
    .getByRole("button", { name: "更多" })
    .click();
  await page.getByRole("menuitem", { name: "出站 IP" }).click();
  dialog = page.getByRole("dialog", { name: /check · 出站 IP 设置/ });
  await dialog.getByRole("button", { name: /查看底层 ACL 规则/ }).click();
  rows = dialog.locator("tbody tr");
  await expect(rows).toHaveCount(6);
  await expect(dialog.getByText("8.8.8.8")).toBeVisible();
  await expect(dialog.getByText("192.0.2.0/24")).toBeVisible();
  await expect(dialog.getByText("10.0.0.2")).toBeVisible();
  await dialog.getByText("显示默认规则（3）").click();
  await expect(rows).toHaveCount(9);
  await expect(dialog.getByRole("button", { name: "完全开放" })).toBeEnabled();
});
