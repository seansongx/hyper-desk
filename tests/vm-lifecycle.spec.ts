import { expect, test } from "@playwright/test";

test("create, control power, protect shared parent disk, and delete VM", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("模拟环境 · 不写入宿主机")).toBeVisible();

  // 1. Create blank VM
  await page.getByRole("button", { name: "新建" }).click();
  await expect(page.getByRole("dialog")).toContainText("新建虚拟机");
  await page.getByPlaceholder("例如 Claude-Tokyo").fill("Claude-Tokyo");
  await page.getByRole("button", { name: "创建虚拟机" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Claude-Tokyo" }),
  ).toBeVisible();
  await expect(page.getByText("未保护", { exact: true })).toBeVisible();

  // 2. Power controls: start -> shutdown -> start -> force turnoff
  await page.getByRole("button", { name: "启动" }).click();
  await expect(page.locator(".metadata")).toContainText("运行中");
  await page.getByRole("button", { name: "关机", exact: true }).click();
  await expect(page.locator(".metadata")).toContainText("已关机");
  await page.getByRole("button", { name: "启动" }).click();
  await expect(page.locator(".metadata")).toContainText("运行中");
  await page.getByRole("button", { name: "强制关闭" }).click();
  await expect(page.getByRole("dialog")).toContainText("强制关闭虚拟机");
  await page.getByRole("button", { name: "确认强制关闭" }).click();
  await expect(page.locator(".metadata")).toContainText("已关机");

  // 3. Create diff VM from Claude-Seoul's VHDX and verify shared parent badge
  await page.getByRole("button", { name: "新建" }).click();
  await page.getByPlaceholder("例如 Claude-Tokyo").fill("Claude-Diff");
  await page.getByRole("tab", { name: "基于 VHDX 差分盘" }).click();
  await page
    .getByPlaceholder("输入 .vhdx 完整路径")
    .fill(
      "D:\\Dev\\VMs\\Claude-Seoul\\Virtual Hard Disks\\Claude-Seoul-OS.vhdx",
    );
  await page.getByRole("button", { name: "创建虚拟机" }).click();
  await expect(
    page.getByRole("heading", { name: "Claude-Diff" }),
  ).toBeVisible();

  await page.getByRole("button", { name: /Claude-Seoul/ }).click();
  await page.getByRole("button", { name: "删除" }).click();
  await expect(page.getByRole("dialog")).toContainText("共享盘 · 将保留");
  await page.getByRole("button", { name: "取消" }).click();

  // 4. Delete Claude-Tokyo with name confirmation and opt-in disk deletion
  await page.getByRole("button", { name: /Claude-Tokyo/ }).click();
  await page.getByRole("button", { name: "删除" }).click();
  const confirmBtn = page.getByRole("button", { name: "确认删除" });
  await expect(confirmBtn).toBeDisabled();
  await page.getByRole("checkbox", { name: /同时删除关联的虚拟硬盘/ }).check();
  await page.getByPlaceholder("Claude-Tokyo").fill("Claude-Tokyo");
  await expect(confirmBtn).toBeEnabled();
  await confirmBtn.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Claude-Tokyo/ })).toHaveCount(
    0,
  );
});
