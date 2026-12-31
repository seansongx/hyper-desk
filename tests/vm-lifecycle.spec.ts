import { expect, test } from "@playwright/test";

test("create, control power, protect shared parent disk, and delete VM", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("模拟环境 · 不写入宿主机")).toBeVisible();

  // 1. Create blank VM with nested virtualization and verify it appears in the VM list
  await page.getByRole("button", { name: "新建虚拟机" }).click();
  await expect(page.getByRole("dialog")).toContainText("新建虚拟机");
  await page.getByPlaceholder("例如 Win11-Lab").fill("Win11-Lab");
  await page.getByLabel(/启用嵌套虚拟化/).check();
  await page.getByRole("button", { name: "创建虚拟机" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const tokyoRow = page.locator("tr", { hasText: "Win11-Lab" });
  await expect(tokyoRow).toBeVisible();
  await expect(tokyoRow).toContainText("已关机");
  await expect(tokyoRow).toContainText("4 vCPU · 8 GB");
  await expect(tokyoRow).toContainText("嵌套虚拟化");
  await expect(tokyoRow).toContainText("TPM 2.0");

  // Open console button is always available on the row
  await expect(tokyoRow.getByRole("button", { name: "打开" })).toBeVisible();
  await tokyoRow.getByRole("button", { name: "打开" }).click();

  // Toggle TPM 2.0 while Off via 更多 menu
  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "关闭 TPM 2.0" }).click();
  await expect(tokyoRow).not.toContainText("TPM 2.0");
  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "开启 TPM 2.0" }).click();
  await expect(tokyoRow).toContainText("TPM 2.0");

  // Toggle nested virtualization while Off via 更多 menu
  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "关闭嵌套虚拟化" }).click();
  await expect(tokyoRow).not.toContainText("嵌套虚拟化");
  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "开启嵌套虚拟化" }).click();
  await expect(tokyoRow).toContainText("嵌套虚拟化");

  // 2. Inline power controls directly on the VM list row
  await tokyoRow.getByRole("button", { name: "启动" }).click();
  await expect(tokyoRow).toContainText("运行中");
  await expect(tokyoRow.getByRole("button", { name: "打开" })).toBeVisible();
  await tokyoRow.getByRole("button", { name: "打开" }).click();
  await page.screenshot({ path: "test-results/vm-list.png" });

  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await expect(
    page.getByRole("menuitem", { name: "关闭嵌套虚拟化" }),
  ).toBeDisabled();
  await expect(
    page.getByRole("menuitem", { name: "关闭 TPM 2.0" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  await tokyoRow.getByRole("button", { name: "关机", exact: true }).click();
  await expect(tokyoRow).toContainText("已关机");
  await tokyoRow.getByRole("button", { name: "启动" }).click();
  await expect(tokyoRow).toContainText("运行中");
  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "强制关闭" }).click();
  await expect(page.getByRole("dialog")).toContainText("强制关闭虚拟机");
  await page.getByRole("button", { name: "确认强制关闭" }).click();
  await expect(tokyoRow).toContainText("已关机");

  // 3. Create diff VM from Claude-Seoul's VHDX and verify shared parent badge
  await page.getByRole("button", { name: "新建虚拟机" }).click();
  await page.getByPlaceholder("例如 Win11-Lab").fill("Win11-Diff");
  await page.getByRole("tab", { name: "基于 VHDX 差分盘" }).click();
  await page
    .getByPlaceholder("输入 .vhdx 完整路径")
    .fill("D:\\Dev\\VMs\\Win11-Dev\\Virtual Hard Disks\\Win11-Dev-OS.vhdx");
  await page.getByRole("button", { name: "创建虚拟机" }).click();
  await expect(page.locator("tr", { hasText: "Win11-Diff" })).toBeVisible();

  await page
    .locator("tr", { hasText: "Win11-Dev" })
    .getByRole("button", { name: "更多" })
    .click();
  await page.getByRole("menuitem", { name: "删除" }).click();
  await expect(page.getByRole("dialog")).toContainText("共享盘 · 将保留");
  await page.getByRole("button", { name: "取消" }).click();

  // 4. Delete Claude-Tokyo with name confirmation and opt-in disk deletion
  await tokyoRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "删除" }).click();
  const confirmBtn = page.getByRole("button", { name: "确认删除" });
  await expect(confirmBtn).toBeDisabled();
  await page.getByRole("checkbox", { name: /同时删除关联的虚拟硬盘/ }).check();
  await page.getByPlaceholder("Win11-Lab").fill("Win11-Lab");
  await expect(confirmBtn).toBeEnabled();
  await confirmBtn.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tokyoRow).toHaveCount(0);
});

test("operating on one VM only locks that row while other VMs remain interactive", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const vms = [
      {
        id: "vm-1",
        name: "Win11-Dev",
        state: "Running",
        switches: ["Default Switch"],
        cpu: 4,
        memoryGb: 16,
        generation: 2,
      },
      {
        id: "vm-2",
        name: "Ubuntu-Lab",
        state: "Off",
        switches: ["Default Switch"],
        cpu: 4,
        memoryGb: 8,
        generation: 2,
      },
    ];
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        async invoke(cmd: string, args: { id?: string; action?: string } = {}) {
          if (cmd === "list_vms") return vms;
          if (cmd === "host_info") {
            return {
              switches: [{ name: "Default Switch", type: "Internal" }],
              defaultPath: "D:\\Dev\\VMs",
              suggestedPaths: ["D:\\Dev\\VMs"],
              maxCpu: 16,
              existingVhds: [],
            };
          }
          if (cmd === "list_cached_images") {
            return {
              cacheDir: "D:\\Dev\\VMs\\_images",
              presets: [],
              regions: [],
              extraIsos: [],
              cachedIsos: [],
            };
          }
          if (cmd === "power_vm") {
            await new Promise((r) => setTimeout(r, 450));
            const vm = vms.find((x) => x.id === args.id);
            if (vm) vm.state = args.action === "start" ? "Running" : "Off";
            return vm;
          }
          return null;
        },
      },
    });
  });

  await page.goto("/");
  const seoulRow = page.locator("tr", { hasText: "Win11-Dev" });
  const reaRow = page.locator("tr", { hasText: "Ubuntu-Lab" });
  await expect(seoulRow).toContainText("运行中");

  // Trigger shutdown on Claude-Seoul
  await seoulRow.getByRole("button", { name: "关机" }).click();
  await expect(seoulRow).toContainText("正在关闭");
  await expect(seoulRow.getByRole("button", { name: "打开" })).toBeDisabled();
  await expect(seoulRow.getByRole("button", { name: "关机" })).toBeDisabled();
  await expect(seoulRow.getByRole("button", { name: "更多" })).toBeDisabled();

  // Other VM row and New VM button remain interactive
  await expect(reaRow.getByRole("button", { name: "打开" })).toBeEnabled();
  await expect(reaRow.getByRole("button", { name: "启动" })).toBeEnabled();
  await expect(reaRow.getByRole("button", { name: "更多" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "新建虚拟机" })).toBeEnabled();

  // Once shutdown finishes, Claude-Seoul updates and re-enables
  await expect(seoulRow).toContainText("已关机");
  await expect(seoulRow.getByRole("button", { name: "打开" })).toBeEnabled();
  await expect(seoulRow.getByRole("button", { name: "启动" })).toBeEnabled();
});

test("edit VM config for off VM and hot-swap ISO on running VM", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "虚拟机" })).toBeVisible();

  // 1. Edit Off VM (Ubuntu-Lab): rename, CPU, memory, nested virt, TPM 2.0, mount ISO
  const ubuntuRow = page.locator("tr", { hasText: "Ubuntu-Lab" });
  await ubuntuRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "编辑配置" }).click();

  const editDialog = page.getByRole("dialog", { name: "编辑虚拟机配置" });
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel("虚拟机名称").fill("Ubuntu-Updated");
  await editDialog.getByLabel("CPU 核心").fill("6");
  await editDialog.getByLabel("内存（GB）").fill("12");
  await expect(editDialog.getByLabel(/启用动态内存/)).toBeChecked();
  await editDialog.getByLabel(/启用嵌套虚拟化/).check();
  await expect(editDialog.getByLabel(/启用动态内存/)).not.toBeChecked();
  await editDialog.getByLabel(/启用 TPM 2\.0/).check();
  const isoSelect = editDialog.getByLabel("系统安装镜像（可选）");
  await isoSelect.selectOption("D:\\Dev\\VMs\\_images\\Win11_zh-CN_x64.iso");
  await editDialog.getByRole("button", { name: "保存配置" }).click();
  await expect(editDialog).toHaveCount(0);

  const updatedRow = page.locator("tr", { hasText: "Ubuntu-Updated" });
  await expect(updatedRow).toBeVisible();
  await expect(updatedRow).toContainText("6 vCPU · 12 GB");
  await expect(updatedRow).toContainText("嵌套虚拟化");
  await expect(updatedRow).toContainText("TPM 2.0");

  // 2. Edit Running VM (Win11-Dev): hardware locked, hot ISO mount & eject allowed
  const winRow = page.locator("tr", { hasText: "Win11-Dev" });
  await winRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "编辑配置" }).click();

  const runningDialog = page.getByRole("dialog", { name: "编辑虚拟机配置" });
  await expect(runningDialog).toContainText("虚拟机运行中");
  await expect(runningDialog.getByLabel("虚拟机名称")).toBeDisabled();
  await expect(runningDialog.getByLabel("CPU 核心")).toBeDisabled();
  await expect(runningDialog.getByLabel("内存（GB）")).toBeDisabled();
  await expect(runningDialog.getByLabel(/启用嵌套虚拟化/)).toBeDisabled();
  await expect(runningDialog.getByLabel(/启用 TPM 2\.0/)).toBeDisabled();

  await runningDialog
    .getByLabel("系统安装镜像（可选）")
    .selectOption("D:\\Dev\\VMs\\_images\\Win11_zh-CN_x64.iso");
  await runningDialog.getByRole("button", { name: "保存配置" }).click();
  await expect(runningDialog).toHaveCount(0);

  // Reopen and eject ISO
  await winRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "编辑配置" }).click();
  const reopenDialog = page.getByRole("dialog", { name: "编辑虚拟机配置" });
  await expect(reopenDialog.getByLabel("系统安装镜像（可选）")).toHaveValue(
    "D:\\Dev\\VMs\\_images\\Win11_zh-CN_x64.iso",
  );
  await reopenDialog.getByRole("button", { name: "弹出镜像" }).click();
  await expect(reopenDialog.getByLabel("系统安装镜像（可选）")).toHaveValue("");
  await reopenDialog.getByRole("button", { name: "保存配置" }).click();
  await expect(reopenDialog).toHaveCount(0);
});
