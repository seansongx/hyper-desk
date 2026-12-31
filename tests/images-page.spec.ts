import { expect, test } from "@playwright/test";

test("add images via single Add Image dialog supporting local import and online download", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "虚拟机" })).toBeVisible();

  // Switch to Images page via sidebar navigation
  await page.getByRole("button", { name: /镜像管理/ }).click();
  await expect(page.getByRole("heading", { name: "镜像管理" })).toBeVisible();

  // Only existing Windows group is shown; empty groups are hidden
  await expect(
    page.getByRole("region", { name: "Windows 镜像分组" }),
  ).toBeVisible();

  // Single unified Add Image button in toolbar
  await expect(page.getByRole("button", { name: "添加镜像" })).toBeVisible();
  await expect(page.getByRole("button", { name: "添加本地镜像" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "在线下载镜像" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "手动添加路径" })).toHaveCount(
    0,
  );
  for (const emptyGroup of [
    "Ubuntu 镜像分组",
    "Debian 镜像分组",
    "Rocky / AlmaLinux 镜像分组",
    "Arch / Alpine 镜像分组",
  ]) {
    await expect(page.getByRole("region", { name: emptyGroup })).toHaveCount(0);
  }

  const winRow = page.getByRole("article", { name: "Win11_zh-CN_x64.iso" });
  await expect(winRow).toContainText("Windows 11");
  await expect(winRow).toContainText("x64");
  await expect(winRow).toContainText("zh-CN");

  // Open unified Add Image dialog -> Local Import tab (default)
  await page.getByRole("button", { name: "添加镜像" }).click();
  const addDialog = page.getByRole("dialog", { name: "添加镜像" });
  await expect(addDialog).toBeVisible();
  await expect(
    addDialog.getByRole("tab", { name: "本地导入" }),
  ).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: "test-results/add-image-dialog.png" });

  await addDialog.getByRole("button", { name: "选择本地 ISO 文件" }).click();
  await expect(addDialog).toHaveCount(0);

  // Ubuntu group appears automatically with auto-detected metadata
  const ubuntuGroup = page.getByRole("region", { name: "Ubuntu 镜像分组" });
  await expect(ubuntuGroup).toBeVisible();
  const localRow = page.getByRole("article", {
    name: "ubuntu-24.04.5-live-server-amd64.iso",
  });
  await expect(localRow).toContainText("Ubuntu 24.04.5 LTS Server");
  await expect(localRow).toContainText("amd64");
  await expect(localRow).toContainText("本地文件");
  await expect(localRow).toContainText("Ubuntu-Server 24.04.5 LTS amd64");

  await page.screenshot({
    path: "test-results/images-page.png",
    fullPage: true,
  });

  // Remove imported local ISO record -> empty Ubuntu group disappears again
  await localRow.getByRole("button", { name: "移除" }).click();
  await expect(ubuntuGroup).toHaveCount(0);

  // Open Add Image dialog -> switch to Online Download tab
  await page.getByRole("button", { name: "添加镜像" }).click();
  await expect(addDialog).toBeVisible();
  await addDialog.getByRole("tab", { name: "在线下载" }).click();
  await addDialog.getByRole("button", { name: "官方直连源" }).click();
  await addDialog
    .getByRole("button", { name: "国内镜像源（清华/南大）" })
    .click();

  const ubuntuPreset = addDialog.getByRole("article", {
    name: "Ubuntu 24.04 LTS Server",
  });
  await ubuntuPreset.getByRole("button", { name: "一键下载" }).click();
  await expect(ubuntuPreset).toContainText("已缓存");
  await addDialog.getByRole("button", { name: "关闭" }).click();
  await expect(addDialog).toHaveCount(0);

  // Ubuntu group now appears in the main owned list
  await expect(ubuntuGroup).toBeVisible();
  const cachedUbuntuRow = page.getByRole("article", {
    name: "ubuntu-24.04-live-server-amd64.iso",
  });
  await cachedUbuntuRow
    .getByRole("button", { name: "用此镜像新建 VM" })
    .click();
  const createDialog = page.getByRole("dialog", { name: "新建虚拟机" });
  await expect(createDialog).toBeVisible();
  await expect(createDialog.getByLabel("系统安装镜像（可选）")).toHaveValue(
    "D:\\Dev\\VMs\\_images\\ubuntu-24.04-live-server-amd64.iso",
  );
  await createDialog.getByRole("button", { name: "取消" }).click();

  // Acquire Windows Japan ISO via Online Download tab auto-capture
  await page.getByRole("button", { name: "添加镜像" }).click();
  await addDialog.getByRole("tab", { name: "在线下载" }).click();
  const jpPreset = addDialog.getByRole("article", { name: "日本镜像" });
  await jpPreset.getByRole("button", { name: "从微软官网获取" }).click();
  await expect(jpPreset).toContainText("已缓存");
  await addDialog.getByRole("button", { name: "关闭" }).click();

  // Inline delete confirmation on main list
  const jpRow = page.getByRole("article", { name: "Win11_ja-JP_x64.iso" });
  await expect(jpRow).toBeVisible();
  await jpRow.getByRole("button", { name: "删除" }).click();
  await jpRow.getByRole("button", { name: "确认删除" }).click();
  await expect(jpRow).toHaveCount(0);

  // Switch back to VM management page
  await page.getByRole("button", { name: /虚拟机管理/ }).click();
  await expect(page.getByRole("heading", { name: "虚拟机" })).toBeVisible();
});
