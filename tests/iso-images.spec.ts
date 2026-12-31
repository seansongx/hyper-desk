import { expect, test } from "@playwright/test";

test("select installed image from OS-grouped library dropdown and create VM", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "新建虚拟机" }).click();
  const dialog = page.getByRole("dialog", { name: "新建虚拟机" });
  await expect(dialog).toBeVisible();

  const isoSelect = dialog.getByLabel("系统安装镜像（可选）");
  await expect(isoSelect).toBeVisible();
  await expect(isoSelect).toHaveValue("");

  // Select cached Windows 11 China image from grouped dropdown
  await isoSelect.selectOption("D:\\Dev\\VMs\\_images\\Win11_zh-CN_x64.iso");
  await expect(isoSelect).toHaveValue(
    "D:\\Dev\\VMs\\_images\\Win11_zh-CN_x64.iso",
  );
  await expect(dialog.locator(".iso-selected-path")).toHaveText(
    "D:\\Dev\\VMs\\_images\\Win11_zh-CN_x64.iso",
  );

  // Create VM with selected ISO
  await dialog.getByPlaceholder("例如 Claude-Tokyo").fill("Win11-CN");
  await dialog.getByRole("button", { name: "创建虚拟机" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("tr", { hasText: "Win11-CN" })).toBeVisible();

  // Verify shortcut button navigates to Images management page
  await page.getByRole("button", { name: "新建虚拟机" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "去镜像管理" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "镜像管理" })).toBeVisible();
});
