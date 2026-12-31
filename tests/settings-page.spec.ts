import { expect, test } from "@playwright/test";

test("configure default VM settings and custom images directory", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "虚拟机" })).toBeVisible();

  // Navigate to Settings page
  await page.getByRole("button", { name: "设置" }).click();
  await expect(
    page.getByRole("heading", { name: "设置", exact: true }),
  ).toBeVisible();

  // Fill custom paths and VM defaults
  await page.getByLabel("虚拟机默认保存位置").fill("E:\\HyperV");
  await page.getByLabel("镜像保存目录").fill("E:\\ISOs");
  await page.getByLabel("默认 CPU 核心").fill("8");
  await page.getByLabel("默认内存（GB）").fill("16");
  await page.getByLabel("默认空白盘上限（GB）").fill("100");
  await page.getByLabel(/默认启用动态内存/).check();
  await expect(page.getByLabel(/默认启用动态内存/)).toBeChecked();
  await page.getByLabel(/默认启用嵌套虚拟化/).check();
  await expect(page.getByLabel(/默认启用嵌套虚拟化/)).toBeChecked();
  await expect(page.getByLabel(/默认启用动态内存/)).not.toBeChecked();
  await expect(page.getByLabel(/默认启用 TPM 2\.0/)).toBeChecked();
  await page.getByLabel(/默认启用 TPM 2\.0/).uncheck();

  await page.screenshot({ path: "test-results/settings-page.png" });

  await page.getByRole("button", { name: "保存设置" }).click();
  await expect(page.getByRole("status")).toContainText("已保存");

  // Verify Images page uses custom images directory inside Add Image -> Online Download
  await page.getByRole("button", { name: /镜像管理/ }).click();
  await expect(page.getByRole("heading", { name: "镜像管理" })).toBeVisible();
  await page
    .locator(".list-toolbar")
    .getByRole("button", { name: "添加镜像" })
    .click();
  const addDialog = page.getByRole("dialog", { name: "添加镜像" });
  await addDialog.getByRole("tab", { name: "在线下载" }).click();
  await expect(addDialog).toContainText("E:\\ISOs");
  await addDialog.getByRole("button", { name: "关闭" }).click();

  // Verify Create VM dialog prefills saved defaults and uses E:\ISOs
  await page.getByRole("button", { name: /虚拟机管理/ }).click();
  await page.getByRole("button", { name: "新建虚拟机" }).click();
  const dialog = page.getByRole("dialog", { name: "新建虚拟机" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("保存目录")).toHaveValue("E:\\HyperV");
  await expect(dialog.getByLabel("CPU 核心")).toHaveValue("8");
  await expect(dialog.getByLabel("内存（GB）")).toHaveValue("16");
  await expect(dialog.getByLabel("动态盘上限（GB）")).toHaveValue("100");
  await expect(dialog.getByLabel(/启用动态内存/)).not.toBeChecked();
  await expect(dialog.getByLabel(/启用嵌套虚拟化/)).toBeChecked();
  await expect(dialog.getByLabel(/启用 TPM 2\.0/)).not.toBeChecked();

  const isoSelect = dialog.getByLabel("系统安装镜像（可选）");
  await isoSelect.selectOption("E:\\ISOs\\Win11_zh-CN_x64.iso");
  await expect(isoSelect).toHaveValue("E:\\ISOs\\Win11_zh-CN_x64.iso");
  await dialog.getByRole("button", { name: "取消" }).click();

  // Reset back to defaults
  await page.getByRole("button", { name: "设置" }).click();
  await page.getByRole("button", { name: "恢复默认" }).click();
  await expect(page.getByRole("status")).toContainText("已保存");
  await expect(page.getByLabel("虚拟机默认保存位置")).toHaveValue("");
  await expect(page.getByLabel("镜像保存目录")).toHaveValue("");
  await expect(page.getByLabel("默认 CPU 核心")).toHaveValue("4");
  await expect(page.getByLabel("默认内存（GB）")).toHaveValue("8");
  await expect(page.getByLabel("默认空白盘上限（GB）")).toHaveValue("60");
  await expect(page.getByLabel(/默认启用动态内存/)).not.toBeChecked();
  await expect(page.getByLabel(/默认启用嵌套虚拟化/)).not.toBeChecked();
  await expect(page.getByLabel(/默认启用 TPM 2\.0/)).toBeChecked();
});
