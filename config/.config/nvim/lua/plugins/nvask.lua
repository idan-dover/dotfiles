-- Local plugin (lives in ~/.config/nvim/nvask.nvim): chat window top-right to ask about this config.
return {
  dir = vim.fn.stdpath("config") .. "/nvask.nvim",
  name = "nvask.nvim",
  cmd = "NvAsk",
  keys = {
    { "<leader>ah", function() require("nvask").toggle() end, desc = "Ask about Neovim (nvask)" },
  },
  opts = {},
}
