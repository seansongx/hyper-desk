# xiaofany-update

Tauri 软件的更新模块：官网优先、GitHub 备用，只交出签名核对过的安装包。界面和安装方式由软件自己决定。

先放在 hyper-desk 里用，第二个软件接入时再移到单独的仓库。所以这里不能出现 hyper-desk 自己的东西。

## 接入

1. 注册 `tauri_plugin_updater::Builder::new().build()`。
2. 在 `tauri.conf.json` 里写：

   ```json
   "plugins": {
     "updater": {
       "pubkey": "<公钥>",
       "requireSignedVersion": true,
       "endpoints": [
         "https://xiaofany.com/api/update/<slug>/tauri/{{target}}/{{arch}}/{{current_version}}",
         "https://github.com/<仓库>/releases/latest/download/latest.json"
       ]
     }
   }
   ```

3. 用 `tauri signer sign --app-version <版本>` 给安装包签名，把 `latest.json` 传到 GitHub Release。
4. 调用 `check`、`download`。安装包存到电脑上、下次打开再装的，装之前用 `verify` 再核对一次。

## 要知道的

- 第一个给出答复的地址说了算。官网回答「没有更新」时不会再问 GitHub，这样撤回的版本不会从 GitHub 装上。
- 所以**软件在官网登记以后，每个版本都要发到官网**，只发 GitHub 的版本用户收不到。
- 官网上还没登记（404）时会用 GitHub。
