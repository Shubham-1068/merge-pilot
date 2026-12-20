$path = "E:\pj1\frontend\components\cmsfullform\sidebar.tsx"
$c = Get-Content $path -Raw
$old = @"
  function NavItem({
    item,
    level = 0,
    parentId = ``"``",
  }: {
    item: MenuItem | SubMenuItem
    level?: number
    parentId?: string
  }) {
    const itemId = ```${parentId}-`${item.id}``
    const isExpanded = expandedItems.has(itemId)
    const hasChildren = item.children && item.children.length > 0
    const showText = menuState === ``"full``" || (menuState === ``"collapsed``" && isHovered) || (isMobile && isMobileMenuOpen)
    const showExpandIcon = hasChildren && showText

    const paddingLeft = level === 0 ? ``"px-3``" : level === 1 ? ``"pl-8 pr-3``" : ``"pl-12 pr-3``"

    const content = (
      <div
        className={cn(
          ``"flex items-center py-2 text-sm rounded-md transition-colors sidebar-menu-item hover:bg-gray-50 dark:hover:bg-[#1F1F23] relative group cursor-pointer``",
          paddingLeft,
        )}
        onClick={() => {
          if (hasChildren) {
            toggleExpanded(itemId)
          } else if (item.href) {
            // Navigate to the href
            window.location.href = item.href
            handleNavigation()
          }
        }}
        title={menuState === ``"collapsed``" && !isHovered && !isMobile ? item.label : undefined}
      >
        {item.icon ? <item.icon className=``"h-4 w-4 flex-shrink-0 sidebar-menu-icon``" /> : null}

        {showText && (
          <>
            <span className=``"ml-3 flex-1 transition-opacity duration-200 sidebar-menu-text``">{item.label}</span>

            {/* Badges and indicators */}
            <div className=``"flex items-center space-x-1``">
              {item.isNew && (
                <span className=``"px-1.5 py-0.5 text-xs bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 rounded-full``">
                  New
                </span>
              )}
              {item.badge && (
                <span className=``"px-1.5 py-0.5 text-xs bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400 rounded-full``">
                  {item.badge}
                </span>
              )}
              {showExpandIcon && (
                <ChevronDown
                  className={cn(``"h-3 w-3 transition-transform duration-200``", isExpanded ? ``"rotate-180``" : ``"rotate-0``")}
                />
              )}
            </div>
          </>
        )}

        {/* Tooltip for collapsed state when not hovered and not mobile */}
        {menuState === ``"collapsed``" && !isHovered && !isMobile && (
          <div className=``"absolute left-full ml-2 px-2 py-1 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap z-50``">
            {item.label}
            {item.badge && <span className=``"ml-1 text-blue-300``">({item.badge})</span>}
          </div>
        )}
      </div>
    )

    return (
      <div>
        {item.href && !hasChildren ? <Link href={item.href}>{content}</Link> : content}
        {hasChildren && isExpanded && showText && (
          <div className=``"mt-1 space-y-1``">
            {item.children!.map((child) => (
              <NavItem key={child.id} item={child} level={level + 1} parentId={itemId} />
            ))}
          </div>
        )}
      </div>
    )
  }
"@
