local root = vim.env.DOTFILES_LOCAL_DIR or ((vim.env.XDG_CONFIG_HOME or (vim.env.HOME .. "/.config")) .. "/dotfiles")
root = vim.fn.fnamemodify(root, ":p")
local result = { allow_downloads = false, excluded = {} }
local ok, lines = pcall(vim.fn.readfile, root .. "/settings.json")
if ok then
  local valid, settings = pcall(vim.json.decode, table.concat(lines, "\n"))
  if valid and type(settings) == "table" then
    result.allow_downloads = settings.allow_downloads == true
  end
end
local exclude_path = vim.env.DOTFILES_EXCLUDE_FILE or "exclude"
if exclude_path:sub(1, 1) == "~" then
  exclude_path = vim.fn.fnamemodify(exclude_path, ":p")
elseif exclude_path:sub(1, 1) ~= "/" then
  exclude_path = root .. "/" .. exclude_path
end
local available, exclusions = pcall(vim.fn.readfile, exclude_path)
if available then
  for _, name in ipairs(exclusions) do
    name = vim.trim(name)
    if name ~= "" and name:sub(1, 1) ~= "#" then
      result.excluded[name] = true
    end
  end
end
return result
