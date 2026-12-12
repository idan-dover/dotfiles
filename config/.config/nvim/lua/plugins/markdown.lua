return {
  {
    "mfussenegger/nvim-lint",
    opts = function()
      local linter = require("lint").linters["markdownlint-cli2"]
      local parse = linter.parser
      linter.parser = function(...)
        return vim.tbl_filter(function(d)
          return not (d.message or ""):find("MD013", 1, true)
        end, parse(...))
      end
    end,
  },
}
