import { test, expect } from "@playwright/test";

test("manage multiple proxy IPs, clear rules to open, and verify VM", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("模拟环境 · 不写入宿主机")).toBeVisible();
  await expect(page.getByText("已保护")).toBeVisible();
  await page.screenshot({ path: "test-results/overview.png" });

  // Add an all-port proxy IP and a specific-port proxy IP, remove the old one
  await page.getByPlaceholder("输入 IPv4 地址").fill("1.2.3.4");
  await page.getByRole("button", { name: "添加" }).click();
  await page.getByPlaceholder("输入 IPv4 地址").fill("5.6.7.8");
  await page.getByPlaceholder("全端口").fill("8388");
  await page.getByRole("button", { name: "添加" }).click();
  await page.getByRole("button", { name: "移除 91.193.233.136:8388" }).click();

  await page.getByRole("button", { name: "预览变更" }).click();
  await expect(page.getByRole("dialog")).toContainText("91.193.233.136:8388");
  await expect(page.getByRole("dialog")).toContainText("1.2.3.4");
  await expect(page.getByRole("dialog")).toContainText("5.6.7.8:8388");
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await expect(page.getByText("已回读确认")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("1.2.3.4", { exact: true })).toBeVisible();
  await expect(page.getByText("5.6.7.8:8388", { exact: true })).toBeVisible();

  await page.getByText("验证出口", { exact: true }).click();
  await page.getByPlaceholder("输入命令返回的 IP").fill("1.1.1.1");
  await page.getByText("记录结果").click();
  await expect(page.getByText("手动 · 1.1.1.1")).toBeVisible();

  // Clear all rules to open
  await page.getByRole("button", { name: "完全开放" }).click();
  await expect(page.getByRole("dialog")).toContainText("全部扩展 ACL");
  await page.getByRole("button", { name: "确认完全开放" }).click();
  await expect(page.getByText("已清除并回读确认")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("未保护", { exact: true })).toBeVisible();

  // Switch VM and preview enabling with an all-port IP
  await page.getByRole("button", { name: /REA/ }).click();
  await expect(page.getByText("未保护")).toBeVisible();
  await expect(page.getByText("未实测")).toBeVisible();
  await page.getByPlaceholder("输入 IPv4 地址").fill("1.2.3.4");
  await page.getByRole("button", { name: "添加" }).click();
  await page.getByRole("button", { name: "预览启用" }).click();
  await expect(page.getByRole("dialog")).toContainText("DHCP");
  await page.getByText("取消").click();
  await expect(page.getByText("未保护")).toBeVisible();
});
