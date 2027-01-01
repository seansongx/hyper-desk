import { expect, test, type Page } from "@playwright/test";

type Call = { cmd: string; args: Record<string, unknown> };

// 用可修改的虚拟机状态代替真实后端，并记下每次调用。
async function mockBackend(page: Page) {
  await page.addInitScript(() => {
    const vm = {
      id: "vm-1",
      name: "Proxy-VM",
      state: "Off",
      switches: ["", "LAN"],
      currentSwitch: "LAN",
      cpu: 2,
      memoryGb: 4,
      generation: 2,
      status: "protected",
      endpoints: ["192.0.2.1"],
      restricted: true,
      spares: ["备用网卡"],
    };
    const calls: unknown[] = [];
    Object.assign(window, {
      vm,
      calls,
      isTauri: true,
      __TAURI_INTERNALS__: {
        async invoke(cmd: string, args: Record<string, unknown> = {}) {
          calls.push({ cmd, args });
          if (cmd === "list_vms") return [{ ...vm }];
          if (cmd === "host_info")
            return {
              switches: [
                { name: "LAN", type: "External" },
                { name: "LAN2", type: "External" },
              ],
              defaultPath: "D:\\VMs",
              suggestedPaths: [],
              maxCpu: 8,
              existingVhds: [],
            };
          if (cmd === "read_rules")
            return {
              status: vm.status,
              reason: "",
              endpoints: vm.endpoints,
              spares: vm.spares,
              adapters: [{ id: "nic", connected: true, rules: [], basic: [] }],
            };
          if (cmd === "update_vm") return { ...vm };
          if (cmd === "power_vm") {
            if (args.requireRestricted && !vm.restricted) throw "已阻止启动";
            vm.state = "Running";
            return { id: vm.id, state: vm.state };
          }
          throw "Unexpected command";
        },
      },
    });
  });
  await page.goto("/");
}

const loseRules = (page: Page) =>
  page.evaluate(() => {
    Object.assign((window as unknown as { vm: object }).vm, {
      status: "open",
      endpoints: [],
      restricted: false,
      spares: [],
    });
  });

const callsTo = (page: Page, cmd: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { calls: Call[] }).calls.filter(
        (c) => c.cmd === name,
      ),
    cmd,
  );

test("warns when a restricted VM loses its rules and can stop requiring them", async ({
  page,
}) => {
  await mockBackend(page);
  const row = page.locator("tr", { hasText: "Proxy-VM" });
  const alert = page.getByRole("alert").filter({ hasText: "出站限制已失效" });
  await expect(row).toContainText("限 1 个 IP");
  await expect(alert).toHaveCount(0);

  await loseRules(page);
  await page.getByRole("button", { name: "刷新" }).click();
  await expect(alert).toContainText("Proxy-VM");
  await page.screenshot({ path: "test-results/restriction-lost.png" });

  await alert.getByRole("button", { name: "重新设置" }).click();
  const dialog = page.getByRole("dialog", { name: /Proxy-VM · 出站 IP 设置/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "关闭" }).click();

  await alert.getByRole("button", { name: "不再要求限制" }).click();
  await expect(alert).toHaveCount(0);
  await row.getByRole("button", { name: "启动" }).click();
  await expect(row).toContainText("运行中");
  const [call] = await callsTo(page, "power_vm");
  expect(call.args.requireRestricted).toBe(false);
});

test("refuses to start a VM whose rules disappeared after the last refresh", async ({
  page,
}) => {
  await mockBackend(page);
  const row = page.locator("tr", { hasText: "Proxy-VM" });
  await expect(row).toContainText("限 1 个 IP");
  await loseRules(page);
  await row.getByRole("button", { name: "启动" }).click();
  await expect(page.getByText("已阻止启动")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "出站限制已失效" }),
  ).toBeVisible();
  await expect(row).toContainText("已关机");
});

test("remembers the restriction after the app restarts", async ({ page }) => {
  await mockBackend(page);
  await expect(page.locator("tr", { hasText: "Proxy-VM" })).toContainText(
    "限 1 个 IP",
  );
  await page.addInitScript(() => {
    Object.assign((window as unknown as { vm: object }).vm, {
      status: "open",
      endpoints: [],
      restricted: false,
    });
  });
  await page.reload();
  await expect(
    page.getByRole("alert").filter({ hasText: "出站限制已失效" }),
  ).toBeVisible();
});

test("editing keeps the restricted adapter selected", async ({ page }) => {
  await mockBackend(page);
  const row = page.locator("tr", { hasText: "Proxy-VM" });
  await row.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "编辑配置" }).click();
  const dialog = page.getByRole("dialog");
  const select = dialog.getByLabel("虚拟交换机");
  await expect(select).toHaveValue("LAN");
  await select.selectOption("LAN2");
  await dialog.getByRole("button", { name: /保存/ }).click();
  await expect(dialog).toHaveCount(0);
  const [call] = await callsTo(page, "update_vm");
  expect(call.args).toMatchObject({
    requireRestricted: true,
    spec: { switchName: "LAN2" },
  });
});

test("points out open spare adapters and all-port proxies", async ({
  page,
}) => {
  await mockBackend(page);
  const row = page.locator("tr", { hasText: "Proxy-VM" });
  await expect(row).toContainText("备用网卡未限制");
  await row.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "出站 IP" }).click();
  const dialog = page.getByRole("dialog", { name: /Proxy-VM · 出站 IP 设置/ });
  await expect(dialog.getByText(/备用网卡.*没有限制规则/)).toBeVisible();
  const portHint = dialog.getByText(/域名查询可能不经过代理/);
  await expect(portHint).toBeVisible();
  await page.screenshot({ path: "test-results/outbound-hints.png" });

  await dialog.getByRole("button", { name: "移除 192.0.2.1" }).click();
  await dialog.getByPlaceholder("输入 IPv4 地址").fill("192.0.2.1");
  await dialog.getByPlaceholder("全端口").fill("8388");
  await dialog.getByRole("button", { name: "添加" }).click();
  await expect(portHint).toHaveCount(0);
});
