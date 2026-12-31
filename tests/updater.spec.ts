import { expect, test } from "@playwright/test";

test("settings displays version and checks GitHub updates without a disable toggle", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "设置" }).click();

  await expect(page.getByRole("heading", { name: "版本与更新" })).toBeVisible();
  await expect(page.getByText("当前版本 v0.1.0")).toBeVisible();
  await expect(page.getByText(/关闭自动更新|禁用自动更新/)).toHaveCount(0);

  await page.getByRole("button", { name: "检查更新" }).click();
  await expect(page.getByText("已是最新版本")).toBeVisible();
});

test("available GitHub release appears in header and updates through dialog", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      __DEMO_UPDATE_INFO__: {
        currentVersion: "0.1.0",
        latestVersion: "0.2.0",
        hasUpdate: true,
        noReleases: false,
        installKind: "portable",
        releaseName: "HyperDesk v0.2.0",
        notes: "- 新增自动更新支持\n- 修复若干问题",
        publishedAt: "2027-01-01T00:00:00Z",
        releaseUrl:
          "https://github.com/seansongx/hyper-desk/releases/tag/v0.2.0",
        assetName: "HyperDesk_0.2.0_x64-portable.exe",
        assetKind: "portable",
        assetSize: 2_400_000,
      },
    });
  });

  await page.goto("/");
  const headerBtn = page.getByRole("button", { name: "发现新版本 v0.2.0" });
  await expect(headerBtn).toBeVisible();
  await headerBtn.click();

  const dialog = page.getByRole("dialog", { name: "发现新版本" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("v0.1.0");
  await expect(dialog).toContainText("v0.2.0");
  await expect(dialog).toContainText("便携版自动替换");
  await expect(dialog).toContainText("新增自动更新支持");

  await dialog.getByRole("button", { name: "立即更新" }).click();
  await expect(dialog).toContainText("正在重启应用以完成更新");
});
