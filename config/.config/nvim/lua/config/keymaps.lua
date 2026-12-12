-- Keymaps are automatically loaded on the VeryLazy event
-- Default keymaps that are always set: https://github.com/LazyVim/LazyVim/blob/main/lua/lazyvim/config/keymaps.lua
-- Add any additional keymaps here

-- Leave insert mode with jk
vim.keymap.set("i", "jk", "<Esc>", { desc = "Exit insert mode" })

-- Option+click opens the link under the mouse
vim.keymap.set("n", "<A-LeftMouse>", "<LeftMouse>gx", { remap = true, desc = "Open link under mouse" })
