vim.api.nvim_create_user_command("NvAsk", function(o)
  require("nvask").open(o.args)
end, { nargs = "*", desc = "Ask about my Neovim config" })
