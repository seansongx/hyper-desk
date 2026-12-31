import { test, expect } from "@playwright/test";

test("manage outbound IPs in compact modal with inline confirmation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("模拟环境 · 不写入宿主机")).toBeVisible();
  await expect(page.getByRole("heading", { name: "虚拟机" })).toBeVisible();

  const seoulRow = page.locator("tr", { hasText: "Win11-Dev" });
  await expect(seoulRow).toContainText("4 vCPU · 16 GB");
  await expect(seoulRow).toContainText("限 1 个 IP");

  // Open compact outbound IP settings modal for Win11-Dev
  await seoulRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "出站 IP" }).click();
  const dialog = page.getByRole("dialog", {
    name: /Win11-Dev · 出站 IP 设置/,
  });
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: "test-results/outbound-dialog.png" });

  // Add an all-port IP and a specific-port IP, remove the old one
  await dialog.getByPlaceholder("输入 IPv4 地址").fill("1.2.3.4");
  await dialog.getByRole("button", { name: "添加" }).click();
  await dialog.getByPlaceholder("输入 IPv4 地址").fill("5.6.7.8");
  await dialog.getByPlaceholder("全端口").fill("8388");
  await dialog.getByRole("button", { name: "添加" }).click();
  await dialog
    .getByRole("button", { name: "移除 198.51.100.10:8388" })
    .click();

  // Submit shows inline confirmation inside the same dialog (no nested modal)
  await dialog.getByRole("button", { name: "保存并应用" }).click();
  const confirmBox = dialog.getByRole("region", { name: "确认变更" });
  await expect(confirmBox).toContainText("198.51.100.10:8388");
  await expect(confirmBox).toContainText("1.2.3.4");
  await expect(confirmBox).toContainText("5.6.7.8:8388");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await confirmBox.getByRole("button", { name: "确认应用" }).click();

  await expect(dialog.getByText("已回读确认")).toBeVisible();
  await expect(dialog.getByText("1.2.3.4", { exact: true })).toBeVisible();
  await expect(dialog.getByText("5.6.7.8:8388", { exact: true })).toBeVisible();

  // Clear all rules to open via inline confirmation
  await dialog.getByRole("button", { name: "完全开放" }).click();
  const clearBox = dialog.getByRole("region", { name: "确认完全开放" });
  await expect(clearBox).toContainText("全部扩展 ACL");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await clearBox.getByRole("button", { name: "确认完全开放" }).click();
  await expect(dialog.getByText("已清除并回读确认")).toBeVisible();
  await expect(dialog.getByText("未限制", { exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(seoulRow).not.toContainText("限 ");

  // Open Ubuntu-Lab outbound IP modal and preview enable via inline confirmation
  const reaRow = page.locator("tr", { hasText: "Ubuntu-Lab" });
  await reaRow.getByRole("button", { name: "更多" }).click();
  await page.getByRole("menuitem", { name: "出站 IP" }).click();
  const reaDialog = page.getByRole("dialog", { name: /Ubuntu-Lab · 出站 IP 设置/ });
  await expect(reaDialog.getByText("未限制", { exact: true })).toBeVisible();
  await expect(reaDialog.getByLabel(/同时放行宿主机 DHCP/)).toBeChecked();
  await reaDialog.getByPlaceholder("输入 IPv4 地址").fill("1.2.3.4");
  await reaDialog.getByRole("button", { name: "添加" }).click();
  await reaDialog.getByRole("button", { name: "启用限制" }).click();
  const enableBox = reaDialog.getByRole("region", { name: "确认变更" });
  await expect(enableBox).toContainText("DHCP");
  await expect(enableBox).toContainText("UDP 68 ↔ 67");
  await enableBox.getByRole("button", { name: "取消" }).click();
  await expect(reaDialog.getByText("未限制", { exact: true })).toBeVisible();
});
