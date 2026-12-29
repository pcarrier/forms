{
  description = "Form language and formic.id playgrounds";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];
    in {
      devShells = nixpkgs.lib.genAttrs systems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          tools = with pkgs; [ nodejs_24 pnpm_12 ];
        in {
          default = pkgs.mkShellNoCC { packages = tools; };

          benchmarks = pkgs.mkShell {
            packages = tools ++ (with pkgs; [ git nim emscripten ])
              ++ pkgs.lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.util-linux;

            # The browser benchmarks use require("playwright-core") and headless Chromium.
            NODE_PATH = pkgs.linkFarm "node_modules" { playwright-core = pkgs.playwright-driver; };
            PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.selectBrowsers {
              withChromium = false;
              withFirefox = false;
              withWebkit = false;
              withFfmpeg = false;
            };
          };
        });
    };
}
