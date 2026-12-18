# Run once on macOS after cap sync ios. Re-running does not duplicate the target.
require 'xcodeproj'
Dir.chdir(__dir__)
project = Xcodeproj::Project.open('App.xcodeproj')
app = project.targets.find { |t| t.name == 'App' }
abort 'App target missing' unless app
exit if project.targets.any? { |t| t.name == 'Presence' }
widget = project.new_target(:app_extension, 'Presence', :ios, '15.0')
group = project.main_group.new_group('Presence', 'Presence')
widget.add_file_references([group.new_file('Presence.swift')])
group.new_file('Info.plist')
group.new_file('Presence.entitlements')
widget.build_configurations.each do |c|
  c.build_settings.merge!({
    'PRODUCT_NAME' => 'Presence',
    'PRODUCT_MODULE_NAME' => 'Presence',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'app.ourplace.together.Presence',
    'INFOPLIST_FILE' => 'Presence/Info.plist',
    'CODE_SIGN_ENTITLEMENTS' => 'Presence/Presence.entitlements',
    'SWIFT_VERSION' => '5.0',
    'CURRENT_PROJECT_VERSION' => '20003',
    'MARKETING_VERSION' => '2.0.0',
    'APPLICATION_EXTENSION_API_ONLY' => 'YES',
    'SKIP_INSTALL' => 'YES',
    'LD_RUNPATH_SEARCH_PATHS' => '$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
  })
end
app.build_configurations.each { |c| c.build_settings['CODE_SIGN_ENTITLEMENTS'] = 'App/App.entitlements' }
app.add_dependency(widget)
phase = app.new_copy_files_build_phase('Embed App Extensions')
phase.dst_subfolder_spec = '13'
phase.add_file_reference(widget.product_reference).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
project.save
