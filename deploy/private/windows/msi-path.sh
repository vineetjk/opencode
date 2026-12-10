#!/bin/sh
# Adds the user PATH entry to an MSI built from rockycode.wxs, which wixl cannot express.
#
# Usage: sh msi-path.sh rockycode.msi
#
# The Environment row is what WiX writes for <Environment Name="PATH" Value="[INSTALLDIR]" Part="last" Action="set"
# Permanent="no" System="no"/>: "=-" sets the variable at install and removes the added part at uninstall, and "[~];"
# keeps the existing value in front. The two actions are the standard ones at their standard sequence numbers.
set -eu

msi=${1:?usage: msi-path.sh <file.msi>}

msibuild "$msi" -q "CREATE TABLE \`Environment\` (\`Environment\` CHAR(72) NOT NULL, \`Name\` CHAR(255) NOT NULL LOCALIZABLE, \`Value\` CHAR(255) LOCALIZABLE, \`Component_\` CHAR(72) NOT NULL PRIMARY KEY \`Environment\`)"
msibuild "$msi" -q "INSERT INTO \`Environment\` (\`Environment\`, \`Name\`, \`Value\`, \`Component_\`) VALUES ('UserPath', '=-PATH', '[~];[INSTALLDIR]', 'Executable')"
msibuild "$msi" -q "INSERT INTO \`InstallExecuteSequence\` (\`Action\`, \`Sequence\`) VALUES ('RemoveEnvironmentStrings', 3300)"
msibuild "$msi" -q "INSERT INTO \`InstallExecuteSequence\` (\`Action\`, \`Sequence\`) VALUES ('WriteEnvironmentStrings', 5200)"
