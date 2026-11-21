Pod::Spec.new do |s|
  s.name           = 'AudioRoute'
  s.version        = '1.0.0'
  s.summary        = 'Whether sound is going to private listening (headphones or earbuds) right now'
  s.description    = 'Live Coaching speaks a cue only when it can reach the listener alone.'
  s.author         = ''
  s.homepage       = 'https://familybridgeapp.com'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
