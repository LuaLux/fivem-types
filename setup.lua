-- Setup script for fresh FiveM resources written in Nebra.
--
-- Usage:
--   nebra create https://raw.githubusercontent.com/nebra-lang/fivem-types/main/setup.lua my-resource
--
-- Scaffolds a standard FiveM resource layout (client / server / shared script
-- folders), an fxmanifest.lua wired to the compiled `out/` Lua, a nebra.toml with
-- the client/server `[sides]` split, and installs `fivem-types` for the native
-- + runtime type declarations.

local function projectNameFromCwd()
    local cwd = project.cwd() or "."
    if cwd:sub(-1) == "/" then cwd = cwd:sub(1, -2) end
    local name = cwd:match("([^/\\]+)$") or "fivem-resource"
    return (name:gsub("[^%w%-_]", "-"))
end

local projectName = projectNameFromCwd()
print("Scaffolding FiveM resource: " .. projectName)

------------------------------------------------------------
-- nebra.toml — Nebra build config
------------------------------------------------------------

project.writeConfig("nebra.toml", {
    name = projectName,
    version = "0.1.0",
    target = "5.4",
    source = "src",
    output = "out",
    -- The resource ships compiled Lua at runtime; consumers don't import this
    -- resource as a typed library, so skip declaration emission.
    generate_declarations = false,
    dependencies = {
        ["fivem-types"] = "fivem",
    },
    code = {
        -- FiveM's Lua is 1-based; keep `array[1]` meaning the first element so
        -- index math matches what a FiveM dev expects.
        index_base = 1,
    },
    -- A file's side comes from the folder it lives in. Natives / runtime
    -- functions tagged @side(server) are unreachable from src/client/** (and
    -- vice-versa); shared code can call only @side(shared) members.
    sides = {
        ["src/client/**"] = { "client", "shared" },
        ["src/server/**"] = { "server", "shared" },
        ["src/shared/**"] = { "shared" },
    },
})

-- fxmanifest.lua lives at the resource root next to the compiled `out/` folder,
-- so FiveM reads it directly — no asset copying needed.

------------------------------------------------------------
-- fxmanifest.lua — FiveM resource manifest
------------------------------------------------------------

-- Reference: https://docs.fivem.net/docs/scripting-reference/resource-manifest/
-- Script directives support globbing, so we point them at the compiled output
-- folders. `shared_scripts` load on both sides before client/server scripts.
local manifest = ([[
fx_version 'cerulean'
game 'gta5'

author '%s'
description ''
version '0.1.0'

-- As of June 2025 all FiveM Lua runs on 5.4; this is kept for older artifacts.
lua54 'yes'

shared_scripts {
    'out/shared/**/*.lua',
}

client_scripts {
    'out/client/**/*.lua',
}

server_scripts {
    'out/server/**/*.lua',
}
]]):format(projectName)

project.writeFile("fxmanifest.lua", manifest)

------------------------------------------------------------
-- Folder scaffolds with stub entry files
------------------------------------------------------------

local function entryNebra(side)
    return ([[
-- %s-side entry point. Compiled to out/%s/main.lua and loaded by fxmanifest.lua.

CreateThread(function()
    print("%s: %s started")
end)
]]):format(side, side, projectName, side)
end

project.writeFile("src/client/main.neb", entryNebra("client"))
project.writeFile("src/server/main.neb", entryNebra("server"))
project.writeFile("src/shared/main.neb", ([[
-- Shared code runs on both client and server. Only @side(shared) members are
-- reachable here.

print("%s: shared loaded")
]]):format(projectName))

------------------------------------------------------------
-- .gitignore
------------------------------------------------------------

project.writeGitignore(".gitignore", { "out/" })

------------------------------------------------------------
-- Install dependencies (pulls fivem-types into nebra_modules/)
------------------------------------------------------------

local installOk = project.installDeps(nil, false)
if not installOk then
    print()
    print("warning: `nebra install` failed. Run it manually once your network is up.")
end

------------------------------------------------------------
-- Done
------------------------------------------------------------

print()
print("FiveM resource scaffolded:")
print("  src/client/main.neb   -- client-side entry  -> out/client/main.lua")
print("  src/server/main.neb   -- server-side entry  -> out/server/main.lua")
print("  src/shared/main.neb   -- shared / both       -> out/shared/main.lua")
print("  fxmanifest.lua        -- FiveM manifest (globs the compiled out/ Lua)")
print("  nebra.toml              -- Nebra build config (sides + fivem-types types)")
print()
print("Note: FiveM has no module loader — split a side into multiple files freely")
print("(they share the global scope); the manifest globs load them. Avoid `import`.")
print()
print("Next: `nebra build` (or `nebra watch`), then drop this folder into your server's")
print("`resources/` directory and `ensure " .. projectName .. "`.")
