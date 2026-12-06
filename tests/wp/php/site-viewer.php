<?php
// Sets the viewer a page is drawn with when it names none, as the settings screen stores it.
//
//   php site-viewer.php <caveview|lochviewer>
require '/var/www/html/wp-load.php';

update_option( 'silex_ce_viewer', (string) $argv[1] );
echo get_option( 'silex_ce_viewer' );
