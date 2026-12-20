import { test, expect } from "@playwright/test";

test("access denied offers retry without changing group membership", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        async invoke(cmd: string) {
          if (cmd !== "list_vms") throw "Unexpected command";
          throw "You do not have the required permission";
        },
      },
    });
  });
  await page.goto("/");
  await page.getByText("重新读取").click();
  await expect(page.getByText(/直接双击发布版/)).toBeVisible();
  await expect(page.getByText("设置权限")).toHaveCount(0);
});
