s = open('bot.js').read()

# 1. Update command description - remove [PREMIUM] tag
old = '.setDescription("[PREMIUM] Enable or disable free mode for a script")'
new = '.setDescription("Enable or disable free mode for a script")'
assert s.count(old) == 1, "desc not found"
s = s.replace(old, new)

# 2. Remove premium check from freemode handler
old = '''        const isPrem = await checkPremium(interaction.user.id);
        if (!isPrem) {
          return interaction.reply(premiumRequiredReply("freemode", "Free users cannot use `/freemode`. Upgrade to Premium to enable free mode on your scripts.")).catch(() => {});
        }

        await interaction.deferReply'''
new = '''        await interaction.deferReply'''
assert s.count(old) == 1, "premium check not found"
s = s.replace(old, new)

# 3. Remove /freemode from premiumRequiredReply
old = '      `• 🎮 `/freemode` — enable free mode on your scripts\\n` +'
new = ''
assert s.count(old) == 1, "premiumReply not found"
s = s.replace(old, new)

# 4. Remove /freemode from premium upsell message
old = '            `• 🎮 `/freemode` — Enable free mode on your scripts\\n` +'
new = ''
assert s.count(old) == 1, "upsell not found"
s = s.replace(old, new)

open('bot.js', 'w').write(s)
print("All changes applied")
